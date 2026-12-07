from __future__ import annotations

from pathlib import Path

import networkx as nx
import numpy as np
import pytest

from app.core.city import City
from app.core.params import WorldParams
from app.routing.graph import ROAD_CLASSES, RoadGraph, grid_city
from app.routing.traffic import Incident, edge_minutes, period_for_minute
from app.routing.travel import TravelTimes, build_tables
from app.routing.trip import redirect, start_trip

# ------------------------------------------------------------------- graph


def test_grid_city_shape() -> None:
    graph = grid_city(size=4)
    assert graph.node_count == 16
    assert graph.edge_count == 2 * 2 * 4 * 3  # two directions x two axes x 4 lines x 3 segments


def test_grid_needs_at_least_two_by_two() -> None:
    with pytest.raises(ValueError, match="at least 2 x 2"):
        grid_city(size=1)


def test_nearest_node_finds_the_junction_itself() -> None:
    graph = grid_city(size=6)
    for node in (0, 7, 35):
        assert graph.nearest_node(float(graph.lat[node]), float(graph.lon[node])) == node


def test_edges_within_radius() -> None:
    graph = grid_city(size=6, spacing_m=300)
    lat, lon = float(graph.lat[14]), float(graph.lon[14])
    near = graph.edges_within(lat, lon, 200)
    assert 0 < near.sum() < graph.edge_count
    assert graph.edges_within(lat, lon, 50_000).all()


def test_duplicate_edges_are_rejected() -> None:
    with pytest.raises(ValueError, match="duplicate edges"):
        RoadGraph(
            lat=np.array([0.0, 0.001]),
            lon=np.array([0.0, 0.001]),
            edge_from=np.array([0, 0], dtype=np.int32),
            edge_to=np.array([1, 1], dtype=np.int32),
            edge_length_m=np.array([100.0, 120.0], dtype=np.float32),
            edge_class=np.array([0, 0], dtype=np.uint8),
        )


def test_edge_to_unknown_node_is_rejected() -> None:
    with pytest.raises(ValueError, match="does not exist"):
        RoadGraph(
            lat=np.array([0.0, 0.001]),
            lon=np.array([0.0, 0.001]),
            edge_from=np.array([0], dtype=np.int32),
            edge_to=np.array([5], dtype=np.int32),
            edge_length_m=np.array([100.0], dtype=np.float32),
            edge_class=np.array([0], dtype=np.uint8),
        )


def test_save_and_load_round_trip(tmp_path: Path) -> None:
    graph = grid_city(size=5)
    path = tmp_path / "city" / "roads.npz"
    graph.save(path)
    loaded = RoadGraph.load(path)
    assert loaded.node_count == graph.node_count
    np.testing.assert_array_equal(loaded.edge_to, graph.edge_to)
    np.testing.assert_allclose(loaded.lat, graph.lat)


def test_loading_a_missing_graph_explains_how_to_build_it(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="tools.build_city"):
        RoadGraph.load(tmp_path / "nope.npz")


# ----------------------------------------------------------------- traffic


def test_traffic_periods(params: WorldParams) -> None:
    assert period_for_minute(3 * 60, params.traffic) == "night"
    assert period_for_minute(13 * 60, params.traffic) == "day"
    assert period_for_minute(18 * 60, params.traffic) == "peak"
    assert period_for_minute(24 * 60 + 18 * 60, params.traffic) == "peak"  # next day


def test_roads_are_slower_at_peak_and_main_roads_are_faster(params: WorldParams) -> None:
    graph = grid_city(size=6)
    night = edge_minutes(graph, params.traffic, "night")
    peak = edge_minutes(graph, params.traffic, "peak")
    assert (peak > night).all()
    main = graph.edge_class == ROAD_CLASSES.index("primary")
    assert night[main].mean() < night[~main].mean()


def test_an_incident_slows_only_nearby_roads(params: WorldParams) -> None:
    graph = grid_city(size=8)
    lat, lon = float(graph.lat[27]), float(graph.lon[27])
    jam = Incident("jam", lat, lon, radius_m=350, slowdown=5.0)
    clear = edge_minutes(graph, params.traffic, "day")
    jammed = edge_minutes(graph, params.traffic, "day", [jam])
    affected = graph.edges_within(lat, lon, 350)
    np.testing.assert_allclose(jammed[affected], clear[affected] * 5.0)
    np.testing.assert_allclose(jammed[~affected], clear[~affected])


# ------------------------------------------------------------ travel times


def test_tables_match_networkx_shortest_paths(city: City, params: WorldParams) -> None:
    """Our reversed-graph search must agree with an independent Dijkstra implementation."""
    graph = city.graph
    minutes = edge_minutes(graph, params.traffic, "peak")
    tables = build_tables(graph, [h.node for h in city.hospitals], minutes)

    reference = nx.DiGraph()
    reference.add_weighted_edges_from(
        zip(graph.edge_from.tolist(), graph.edge_to.tolist(), minutes.tolist(), strict=True)
    )
    for index, hospital in enumerate(city.hospitals):
        for node in (0, 17, 50, 99, 143):
            expected = nx.dijkstra_path_length(reference, node, hospital.node)
            assert tables.to_hospital(node, index) == pytest.approx(expected)


def test_path_runs_from_start_to_hospital_and_adds_up(city: City, travel: TravelTimes) -> None:
    tables = travel.at(13 * 60)
    start = 0
    path = tables.path(start, 0)
    assert path[0] == start
    assert path[-1] == city.hospitals[0].node
    to_go = [tables.to_hospital(node, 0) for node in path]
    assert to_go == sorted(to_go, reverse=True)
    assert to_go[-1] == 0


def test_between_hospitals(city: City, travel: TravelTimes) -> None:
    tables = travel.at(13 * 60)
    assert tables.between(0, 0) == 0
    assert tables.between(0, 1) == pytest.approx(tables.to_hospital(city.hospitals[0].node, 1))
    assert tables.between(0, 1) > 0


def test_tables_are_cached_per_traffic_period(travel: TravelTimes) -> None:
    assert travel.at(13 * 60) is travel.at(14 * 60)  # both "day"
    assert travel.at(13 * 60) is not travel.at(18 * 60)  # "day" versus "peak"


def test_an_incident_around_the_hospital_makes_the_trip_longer(
    city: City, travel: TravelTimes
) -> None:
    # A grid has many equally fast routes, so a jam mid-route can be driven around.
    # A jam around the destination itself cannot.
    clear = travel.at(13 * 60)
    hospital = city.hospitals[0]
    jam = Incident("jam", hospital.lat, hospital.lon, 400, 8.0)
    jammed = travel.at(13 * 60, [jam])
    assert jammed.to_hospital(0, 0) > clear.to_hospital(0, 0)
    assert travel.at(13 * 60, [jam]) is jammed


def test_a_jam_mid_route_is_driven_around(city: City, travel: TravelTimes) -> None:
    clear = travel.at(13 * 60)
    path = clear.path(0, 0)
    middle = path[len(path) // 2]
    jam = Incident("jam", float(city.graph.lat[middle]), float(city.graph.lon[middle]), 200, 50.0)
    jammed = travel.at(13 * 60, [jam])
    assert middle not in jammed.path(0, 0)
    assert jammed.to_hospital(0, 0) < clear.to_hospital(0, 0) * 3


# ------------------------------------------------------------------- trips


def test_trip_counts_down_and_arrives(travel: TravelTimes) -> None:
    tables = travel.at(13 * 60)
    trip = start_trip(tables, 0, 0)
    total = trip.remaining_min
    assert total == pytest.approx(tables.to_hospital(0, 0))
    assert not trip.arrived

    halfway = trip.advanced(total / 2)
    assert halfway.remaining_min == pytest.approx(total / 2)
    assert len(halfway.nodes) < len(trip.nodes)

    assert halfway.advanced(total).arrived
    assert trip.advanced(total).arrived
    assert trip.advanced(total).remaining_min == 0


def test_trip_advances_in_small_steps_the_same_as_one_big_step(travel: TravelTimes) -> None:
    trip = start_trip(travel.at(13 * 60), 0, 0)
    stepped = trip
    for _ in range(30):
        stepped = stepped.advanced(0.1)
    assert stepped.remaining_min == pytest.approx(trip.advanced(3.0).remaining_min)
    assert stepped.nodes == trip.advanced(3.0).nodes


def test_position_moves_smoothly_between_junctions(city: City, travel: TravelTimes) -> None:
    trip = start_trip(travel.at(13 * 60), 0, 0)
    start = trip.position(city.graph)
    assert start == (float(city.graph.lat[0]), float(city.graph.lon[0]))
    moved = trip.advanced(0.2).position(city.graph)
    assert moved != start
    step = city.graph.distance_m(trip.nodes[0], trip.nodes[1])
    travelled = np.hypot(*(city.graph.to_metres(*moved)[0] - city.graph.to_metres(*start)[0]))
    assert 0 < travelled < step


def test_polyline_starts_at_the_ambulance_and_ends_at_the_hospital(
    city: City, travel: TravelTimes
) -> None:
    trip = start_trip(travel.at(13 * 60), 0, 0).advanced(1.3)
    line = trip.polyline(city.graph)
    assert line[0] == trip.position(city.graph)
    assert line[-1] == (city.hospitals[0].lat, city.hospitals[0].lon)


def test_redirect_keeps_the_current_road_segment(travel: TravelTimes) -> None:
    tables = travel.at(13 * 60)
    trip = start_trip(tables, 0, 0).advanced(0.2)
    changed = redirect(trip, tables, 1)
    assert changed.hospital_index == 1
    assert changed.next_node == trip.next_node
    assert changed.lead_in == trip.lead_in
    assert changed.remaining_min == pytest.approx(
        trip.lead_in + tables.to_hospital(trip.next_node, 1)
    )


def test_no_route_raises_a_clear_error() -> None:
    graph = RoadGraph(  # a one-way street: node 1 cannot get back to node 0
        lat=np.array([0.0, 0.001]),
        lon=np.array([0.0, 0.0]),
        edge_from=np.array([0], dtype=np.int32),
        edge_to=np.array([1], dtype=np.int32),
        edge_length_m=np.array([100.0], dtype=np.float32),
        edge_class=np.array([2], dtype=np.uint8),
    )
    tables = build_tables(graph, [0], np.array([1.0]))
    with pytest.raises(ValueError, match="no route"):
        tables.path(1, 0)
