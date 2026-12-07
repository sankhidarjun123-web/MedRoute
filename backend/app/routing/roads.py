"""The city's main roads as lines, for drawing a base map that needs no internet."""

from __future__ import annotations

from collections import defaultdict

import numpy as np

from app.routing.graph import ROAD_CLASSES, RoadGraph

MAIN_ROAD_CLASSES = ("motorway", "trunk", "primary")
COORDINATE_DECIMALS = 5  # about one metre


def major_road_lines(
    graph: RoadGraph, classes: tuple[str, ...] = MAIN_ROAD_CLASSES
) -> list[list[tuple[float, float]]]:
    """Join the short segments of each main road into long lines.

    A line runs from one junction or dead end to the next, passing straight through
    points where the road simply continues.
    """
    wanted = [ROAD_CLASSES.index(name) for name in classes]
    chosen = np.isin(graph.edge_class, wanted)
    segments = {
        (min(int(u), int(v)), max(int(u), int(v)))
        for u, v in zip(graph.edge_from[chosen], graph.edge_to[chosen], strict=True)
    }
    neighbours: dict[int, set[int]] = defaultdict(set)
    for u, v in segments:
        neighbours[u].add(v)
        neighbours[v].add(u)

    def point(node: int) -> tuple[float, float]:
        return (
            round(float(graph.lat[node]), COORDINATE_DECIMALS),
            round(float(graph.lon[node]), COORDINATE_DECIMALS),
        )

    unused = set(segments)
    lines: list[list[tuple[float, float]]] = []

    def walk(start: int, towards: int) -> list[int]:
        """Follow the road from `start` through `towards` until it branches or ends."""
        path = [start, towards]
        unused.discard((min(start, towards), max(start, towards)))
        while len(neighbours[path[-1]]) == 2:
            following = next(n for n in neighbours[path[-1]] if n != path[-2])
            edge = (min(path[-1], following), max(path[-1], following))
            if edge not in unused:
                break
            unused.discard(edge)
            path.append(following)
        return path

    # Start from junctions and dead ends, then mop up any closed loops.
    for node in [n for n, linked in neighbours.items() if len(linked) != 2]:
        for other in sorted(neighbours[node]):
            if (min(node, other), max(node, other)) in unused:
                lines.append([point(n) for n in walk(node, other)])
    while unused:
        u, v = min(unused)
        lines.append([point(n) for n in walk(u, v)])
    return lines
