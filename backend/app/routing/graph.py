"""The road network, stored as plain arrays.

Each junction is a node with a latitude and longitude. Each road segment is a one-way
edge from one node to another with a length and a road class. A two-way street is two edges.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import cached_property
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

ROAD_CLASSES = ("motorway", "trunk", "primary", "secondary", "tertiary", "residential", "service")
MAJOR_CLASSES = frozenset({"motorway", "trunk", "primary", "secondary"})

METRES_PER_DEGREE_LAT = 110_540.0
METRES_PER_DEGREE_LON_AT_EQUATOR = 111_320.0


@dataclass(frozen=True, eq=False)
class RoadGraph:
    lat: np.ndarray
    lon: np.ndarray
    edge_from: np.ndarray
    edge_to: np.ndarray
    edge_length_m: np.ndarray
    edge_class: np.ndarray  # index into ROAD_CLASSES

    def __post_init__(self) -> None:
        if len(self.lat) != len(self.lon):
            raise ValueError("lat and lon must have one entry per node")
        edge_arrays = (self.edge_from, self.edge_to, self.edge_length_m, self.edge_class)
        if len({len(a) for a in edge_arrays}) != 1:
            raise ValueError("edge arrays must all have one entry per edge")
        if self.edge_count and max(self.edge_from.max(), self.edge_to.max()) >= self.node_count:
            raise ValueError("an edge refers to a node that does not exist")
        pairs = self.edge_from.astype(np.int64) * self.node_count + self.edge_to
        if len(np.unique(pairs)) != len(pairs):
            raise ValueError("duplicate edges between the same pair of nodes")

    @property
    def node_count(self) -> int:
        return len(self.lat)

    @property
    def edge_count(self) -> int:
        return len(self.edge_from)

    @property
    def centre(self) -> tuple[float, float]:
        return float(self.lat.mean()), float(self.lon.mean())

    @property
    def bounds(self) -> tuple[float, float, float, float]:
        """(south, west, north, east)."""
        return (
            float(self.lat.min()),
            float(self.lon.min()),
            float(self.lat.max()),
            float(self.lon.max()),
        )

    def to_metres(self, lat: np.ndarray | float, lon: np.ndarray | float) -> np.ndarray:
        """Flat x/y coordinates in metres, accurate enough across one city."""
        lon_scale = METRES_PER_DEGREE_LON_AT_EQUATOR * np.cos(np.radians(self.centre[0]))
        return np.column_stack(
            (np.atleast_1d(lon) * lon_scale, np.atleast_1d(lat) * METRES_PER_DEGREE_LAT)
        )

    @cached_property
    def _node_xy(self) -> np.ndarray:
        return self.to_metres(self.lat, self.lon)

    @cached_property
    def _node_tree(self) -> cKDTree:
        return cKDTree(self._node_xy)

    @cached_property
    def _edge_mid_xy(self) -> np.ndarray:
        return (self._node_xy[self.edge_from] + self._node_xy[self.edge_to]) / 2.0

    def nearest_node(self, lat: float, lon: float) -> int:
        _, index = self._node_tree.query(self.to_metres(lat, lon)[0])
        return int(index)

    def edges_within(self, lat: float, lon: float, radius_m: float) -> np.ndarray:
        """True for every edge whose midpoint lies within the radius of the point."""
        offset = self._edge_mid_xy - self.to_metres(lat, lon)[0]
        return np.hypot(offset[:, 0], offset[:, 1]) <= radius_m

    def distance_m(self, node_a: int, node_b: int) -> float:
        return float(np.hypot(*(self._node_xy[node_a] - self._node_xy[node_b])))

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(
            path,
            lat=self.lat.astype(np.float64),
            lon=self.lon.astype(np.float64),
            edge_from=self.edge_from.astype(np.int32),
            edge_to=self.edge_to.astype(np.int32),
            edge_length_m=self.edge_length_m.astype(np.float32),
            edge_class=self.edge_class.astype(np.uint8),
        )

    @classmethod
    def load(cls, path: Path) -> RoadGraph:
        if not path.exists():
            raise FileNotFoundError(
                f"Road graph not found at {path}. Build it with: python -m tools.build_city"
            )
        with np.load(path) as data:
            return cls(
                lat=data["lat"],
                lon=data["lon"],
                edge_from=data["edge_from"],
                edge_to=data["edge_to"],
                edge_length_m=data["edge_length_m"],
                edge_class=data["edge_class"],
            )


def grid_city(
    size: int = 12, spacing_m: float = 300.0, origin: tuple[float, float] = (28.60, 77.20)
) -> RoadGraph:
    """A square grid of two-way streets. Used by tests and as a stand-in city.

    Every fourth street is a main road; the rest are residential.
    """
    if size < 2:
        raise ValueError("a grid city needs at least 2 x 2 junctions")
    lat_step = spacing_m / METRES_PER_DEGREE_LAT
    lon_step = spacing_m / (METRES_PER_DEGREE_LON_AT_EQUATOR * np.cos(np.radians(origin[0])))
    rows, cols = np.divmod(np.arange(size * size), size)
    lat = origin[0] + rows * lat_step
    lon = origin[1] + cols * lon_step

    main = ROAD_CLASSES.index("primary")
    side = ROAD_CLASSES.index("residential")
    sources: list[int] = []
    targets: list[int] = []
    classes: list[int] = []
    for row in range(size):
        for col in range(size):
            node = row * size + col
            if col + 1 < size:  # street running east-west along this row
                road = main if row % 4 == 0 else side
                sources += [node, node + 1]
                targets += [node + 1, node]
                classes += [road, road]
            if row + 1 < size:  # street running north-south along this column
                road = main if col % 4 == 0 else side
                sources += [node, node + size]
                targets += [node + size, node]
                classes += [road, road]
    return RoadGraph(
        lat=lat,
        lon=lon,
        edge_from=np.array(sources, dtype=np.int32),
        edge_to=np.array(targets, dtype=np.int32),
        edge_length_m=np.full(len(sources), spacing_m, dtype=np.float32),
        edge_class=np.array(classes, dtype=np.uint8),
    )
