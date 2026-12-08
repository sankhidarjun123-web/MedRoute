"""Builds the road graph and a PostgreSQL hospital seed from OpenStreetMap.

Run once per city, from the backend folder:

    python -m tools.build_city --name "New Delhi" --lat 28.6139 --lon 77.2090 --radius 6000

It writes two files:

    data/city/roads.npz      the road network (junctions and road segments)
    sql/generated_hospital_seed.sql  city and hospitals to run in PostgreSQL

The names and capacities are made up on purpose: this project must never appear to
state facts about a real hospital.
"""

from __future__ import annotations

import argparse
import logging
from pathlib import Path

import networkx as nx
import numpy as np
import osmnx as ox

from app.core.params import DATA_DIR, MINUTES_PER_DAY, REPO_ROOT, load_world_params
from app.routing.graph import ROAD_CLASSES, RoadGraph

log = logging.getLogger("build_city")

HOSPITAL_COUNT = 12
MIN_HOSPITAL_SPACING_M = 500.0
SQL_DIR = REPO_ROOT / "sql"

# OpenStreetMap road types folded into the seven classes the traffic model knows.
ROAD_CLASS_ALIASES = {
    "unclassified": "residential",
    "living_street": "residential",
    "road": "residential",
}

INVENTED_NAMES = {
    "tertiary": [
        "Aarogya Institute of Medical Sciences",
        "Sanjeevani Super-Speciality Hospital",
        "Jeevan Jyoti Medical College Hospital",
    ],
    "general": [
        "Navjeevan General Hospital",
        "Arunodaya Medical Centre",
        "Dhanvantari General Hospital",
        "Suraksha City Hospital",
        "Niramaya Multi-Speciality Hospital",
    ],
    "community": [
        "Prakash Community Hospital",
        "Shubham Family Hospital",
        "Kalyan Nursing Home",
        "Asha Health Centre",
    ],
}

EVERYTHING = [
    "emergency",
    "cath_lab",
    "stroke_unit",
    "trauma_centre",
    "neurosurgery",
    "obstetrics",
    "nicu",
    "paediatrics",
    "picu",
    "burn_unit",
]

# One row per hospital: capabilities, treatment bays, ICU beds, how full the ICU usually
# is, and how busy walk-in patients alone keep the emergency department (0 to 1).
PROFILES = {
    "tertiary": [
        (EVERYTHING, 46, 30, 0.90, 0.62),
        ([c for c in EVERYTHING if c != "burn_unit"], 40, 26, 0.85, 0.58),
        ([c for c in EVERYTHING if c != "picu"], 36, 24, 0.82, 0.55),
    ],
    "general": [
        (["emergency", "cath_lab", "stroke_unit"], 26, 14, 0.78, 0.60),
        (["emergency", "trauma_centre", "obstetrics", "nicu"], 24, 12, 0.74, 0.52),
        (["emergency", "cath_lab", "paediatrics"], 22, 12, 0.72, 0.56),
        (["emergency", "stroke_unit", "trauma_centre"], 20, 10, 0.70, 0.48),
        (["emergency", "cath_lab", "obstetrics", "paediatrics"], 24, 16, 0.76, 0.54),
    ],
    "community": [
        (["emergency"], 12, 0, 0.0, 0.50),
        (["emergency", "obstetrics"], 10, 4, 0.60, 0.45),
        (["emergency", "paediatrics"], 12, 0, 0.0, 0.48),
        (["emergency"], 10, 6, 0.62, 0.42),
    ],
}


def road_class_index(highway: object) -> int:
    """Map an OpenStreetMap 'highway' value onto one of our road classes."""
    name = highway[0] if isinstance(highway, list) else str(highway)
    name = name.removesuffix("_link")
    name = ROAD_CLASS_ALIASES.get(name, name)
    return ROAD_CLASSES.index(name if name in ROAD_CLASSES else "residential")


def download_roads(lat: float, lon: float, radius_m: float) -> RoadGraph:
    """Download the drivable road network and keep the part where every junction can
    reach every other junction."""
    log.info("Downloading roads within %.0f m of (%.4f, %.4f)...", radius_m, lat, lon)
    raw = ox.graph_from_point((lat, lon), dist=radius_m, network_type="drive", simplify=False)
    connected = max(nx.strongly_connected_components(raw), key=len)
    roads = raw.subgraph(connected)
    log.info("Kept %d of %d junctions (largest connected part).", len(connected), len(raw))

    index_of = {node: i for i, node in enumerate(roads.nodes)}
    lat_array = np.array([roads.nodes[n]["y"] for n in roads.nodes], dtype=np.float64)
    lon_array = np.array([roads.nodes[n]["x"] for n in roads.nodes], dtype=np.float64)

    # Keep one edge per pair of junctions: the shortest.
    best: dict[tuple[int, int], tuple[float, int]] = {}
    for u, v, data in roads.edges(data=True):
        if u == v:
            continue
        key = (index_of[u], index_of[v])
        entry = (float(data["length"]), road_class_index(data.get("highway", "residential")))
        if key not in best or entry[0] < best[key][0]:
            best[key] = entry

    pairs = np.array(list(best.keys()), dtype=np.int32)
    values = list(best.values())
    return RoadGraph(
        lat=lat_array,
        lon=lon_array,
        edge_from=pairs[:, 0],
        edge_to=pairs[:, 1],
        edge_length_m=np.array([v[0] for v in values], dtype=np.float32),
        edge_class=np.array([v[1] for v in values], dtype=np.uint8),
    )


def download_hospital_sites(lat: float, lon: float, radius_m: float) -> list[tuple[float, float]]:
    """Locations of real hospitals in the area (the locations only)."""
    log.info("Downloading hospital locations...")
    found = ox.features_from_point((lat, lon), tags={"amenity": "hospital"}, dist=radius_m)
    points = found.geometry.representative_point()
    return [(float(p.y), float(p.x)) for p in points]


def spread_out(
    sites: list[tuple[float, float]], graph: RoadGraph, count: int, centre: tuple[float, float]
) -> list[int]:
    """Pick `count` road junctions next to hospital sites, spread across the map.

    Starts with the site nearest the centre, then keeps adding the site farthest from
    everything picked so far.
    """
    nodes = sorted({graph.nearest_node(lat, lon) for lat, lon in sites})
    if len(nodes) < count:
        raise ValueError(
            f"Only {len(nodes)} hospital sites found; need {count}. Try a larger radius."
        )
    centre_node = graph.nearest_node(*centre)
    picked = [min(nodes, key=lambda n: graph.distance_m(n, centre_node))]
    while len(picked) < count:
        remaining = [n for n in nodes if n not in picked]
        farthest = max(remaining, key=lambda n: min(graph.distance_m(n, p) for p in picked))
        if min(graph.distance_m(farthest, p) for p in picked) < MIN_HOSPITAL_SPACING_M:
            raise ValueError("Hospital sites are too close together; try a larger radius.")
        picked.append(farthest)
    return picked


def make_hospitals(nodes: list[int], graph: RoadGraph) -> list[dict]:
    """Attach an invented name and an invented profile to each chosen location."""
    params = load_world_params()
    mean_treatment = params.treatment.mean_minutes(params.arrivals.walkin_acuity_mix)
    kinds = ["tertiary"] * 3 + ["general"] * 5 + ["community"] * 4
    counters = {"tertiary": 0, "general": 0, "community": 0}
    hospitals = []
    for position, (node, kind) in enumerate(zip(nodes, kinds, strict=True), start=1):
        slot = counters[kind]
        counters[kind] += 1
        capabilities, bays, icu_beds, icu_occupancy, walkin_load = PROFILES[kind][slot]
        hospitals.append(
            {
                "id": f"H{position:02d}",
                "name": INVENTED_NAMES[kind][slot],
                "kind": kind,
                "lat": round(float(graph.lat[node]), 6),
                "lon": round(float(graph.lon[node]), 6),
                "node": int(node),
                "er_bays": bays,
                "icu_beds": icu_beds,
                "capabilities": capabilities,
                "daily_walkins": round(walkin_load * bays * MINUTES_PER_DAY / mean_treatment, 1),
                "icu_target_occupancy": icu_occupancy,
            }
        )
    return hospitals


def _sql_text(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def write_hospital_seed(
    output_path: Path,
    name: str,
    lat: float,
    lon: float,
    radius_m: float,
    hospitals: list[dict],
) -> None:
    lines = [
        "-- Run after sql/001_schema.sql. Generated by backend/tools/build_city.py.",
        "BEGIN;",
        "INSERT INTO city_settings (id, name, latitude, longitude, radius_m)",
        f"VALUES (1, {_sql_text(name)}, {lat}, {lon}, {radius_m})",
        "ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, latitude = EXCLUDED.latitude,",
        "    longitude = EXCLUDED.longitude, radius_m = EXCLUDED.radius_m;",
        "INSERT INTO hospitals",
        "    (id, name, kind, latitude, longitude, node, er_bays, icu_beds, icu_beds_available, daily_walkins, icu_target_occupancy)",
        "VALUES",
    ]
    hospital_values = []
    capability_values = []
    for hospital in hospitals:
        hospital_values.append(
            "    (" + ", ".join(
                (
                    _sql_text(hospital["id"]),
                    _sql_text(hospital["name"]),
                    _sql_text(hospital["kind"]),
                    str(hospital["lat"]),
                    str(hospital["lon"]),
                    str(hospital["node"]),
                    str(hospital["er_bays"]),
                    str(hospital["icu_beds"]),
                    str(hospital["icu_beds"]),
                    str(hospital["daily_walkins"]),
                    str(hospital["icu_target_occupancy"]),
                )
            ) + ")"
        )
        capability_values.extend(
            f"    ({_sql_text(hospital['id'])}, {_sql_text(capability)}, TRUE)"
            for capability in hospital["capabilities"]
        )
    lines.extend(
        [
            ",\n".join(hospital_values),
            "ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, kind = EXCLUDED.kind,",
            "    latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, node = EXCLUDED.node,",
            "    er_bays = EXCLUDED.er_bays, icu_beds = EXCLUDED.icu_beds, icu_beds_available = EXCLUDED.icu_beds_available,",
            "    daily_walkins = EXCLUDED.daily_walkins, icu_target_occupancy = EXCLUDED.icu_target_occupancy;\n",
            "INSERT INTO hospital_capabilities (hospital_id, capability, available)",
            "VALUES",
            ",\n".join(capability_values),
            "ON CONFLICT (hospital_id, capability) DO UPDATE SET available = TRUE;",
            "COMMIT;",
            "",
        ]
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text("\n".join(lines), encoding="utf-8")


def build(
    name: str, lat: float, lon: float, radius_m: float, roads_path: Path, seed_sql_path: Path
) -> None:
    graph = download_roads(lat, lon, radius_m)
    graph.save(roads_path)
    log.info(
        "Saved %d junctions and %d road segments to %s",
        graph.node_count,
        graph.edge_count,
        roads_path,
    )

    sites = download_hospital_sites(lat, lon, radius_m)
    nodes = spread_out(sites, graph, HOSPITAL_COUNT, (lat, lon))
    hospitals = make_hospitals(nodes, graph)
    write_hospital_seed(seed_sql_path, name, lat, lon, radius_m, hospitals)
    log.info(
        "Saved %d hospitals to %s (from %d real sites)", HOSPITAL_COUNT, seed_sql_path, len(sites)
    )


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--name", default="New Delhi")
    parser.add_argument("--lat", type=float, default=28.6139)
    parser.add_argument("--lon", type=float, default=77.2090)
    parser.add_argument("--radius", type=float, default=6000.0, help="metres")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    build(
        args.name,
        args.lat,
        args.lon,
        args.radius,
        DATA_DIR / "city" / "roads.npz",
        SQL_DIR / "generated_hospital_seed.sql",
    )


if __name__ == "__main__":
    main()
