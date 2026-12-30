"""Local-space details for the Panjin building collections, generated at export."""

from math import atan2

import bpy
from mathutils import Color, Vector

UP = Vector((0, 0, 1))
COLORS = {
    "Terracotta": "9e4939",
    "Spandrel": "532e2a",
    "Bronze": "493930",
    "Clock copper": "c68039",
    "Copper panel": "b47132",
    "Clock face": "c5dede",
    "Clock hands": "681828",
    "Atrium glass": "69828b",
    "Lagoon glass": "578381",
    "Pale glass": "91aead",
    "Champagne": "cfb880",
    "Roof trim": "424949",
}


class Detail:
    def __init__(self):
        self.vertices, self.faces, self.colors = [], [], []

    def pane(self, color, center, along, width, height):
        x, z = along * (width / 2), UP * (height / 2)
        start = len(self.vertices)
        self.vertices.extend((center - x - z, center + x - z, center + x + z, center - x + z))
        self.faces.append(tuple(range(start, start + 4)))
        self.colors.append(color)

    def box(self, color, center, along, width, depth, height):
        x = along * (width / 2)
        y = UP.cross(along) * (depth / 2)
        z = UP * (height / 2)
        start = len(self.vertices)
        for c in (center - z, center + z):
            self.vertices.extend((c - x - y, c + x - y, c + x + y, c - x + y))
        for face in ((3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
            self.faces.append(tuple(start + i for i in face))
            self.colors.append(color)

    def link(self, collection, anchor, name=None):
        mesh = bpy.data.meshes.new("Panjin " + anchor["building"])
        mesh.from_pydata(self.vertices, [], self.faces)
        slots = {}
        for color in dict.fromkeys(self.colors):
            material = bpy.data.materials.new(color)
            rgb = bytes.fromhex(COLORS[color])
            shader = material.node_tree.nodes["Principled BSDF"]
            linear = Color([v / 255 for v in rgb]).from_srgb_to_scene_linear()
            shader.inputs["Base Color"].default_value = (*linear, 1)
            slots[color] = len(mesh.materials)
            mesh.materials.append(material)
        for face, color in zip(mesh.polygons, self.colors):
            face.material_index = slots[color]
        obj = bpy.data.objects.new(name or mesh.name, mesh)
        collection.objects.link(obj)
        obj.parent = anchor
        return obj


def clock(detail, axis, collection, anchor):
    center = Vector((-6, -9, 0))
    across = UP.cross(axis)
    corners = [
        center + 4 * direction for direction in (-axis - across, axis - across, axis + across, -axis + across)
    ]
    detail.box("Clock copper", center + UP * 26, axis, 8, 8, 52)
    for i, corner in enumerate(corners):
        along = (corners[(i + 1) % 4] - corner).normalized()
        out = along.cross(UP)
        dial = center + out * 4.05 + UP * 45.5
        detail.box("Clock face", dial, along, 8, 0.1, 8)
        for k in range(-4, 5):
            w = 0.16 if abs(k) == 4 else 0.045
            detail.box("Bronze", dial + along * k + out * 0.08, along, w, 0.08, 8)
            detail.box("Bronze", dial + UP * k + out * 0.08, along, 8, 0.08, w)
        for k in range(0, 8, 2):
            detail.pane("Copper panel", corner + along * (k + 0.5) + out * 0.035 + UP * 20.75, along, 0.98, 41.5)
        # Each hand pivots at the dial center. Local +Z becomes glTF +Y (12 o'clock).
        for kind, length, width, offset in (("Hour", 2.25, 0.4, 0.18), ("Minute", 3.3, 0.24, 0.3)):
            hand = Detail()
            hand.box("Clock hands", UP * (length / 2), Vector((1, 0, 0)), width, 0.1, length)
            obj = hand.link(collection, anchor, f"Clock{kind}_{i}")
            obj.location = dial + out * offset
            obj.rotation_euler.z = atan2(along.y, along.x)
        detail.box("Clock hands", dial + out * 0.36, along, 0.55, 0.16, 0.55)
    return [[p.x, p.y] for p in corners]


def teaching(detail, a, b, height):
    along = (b - a).normalized()
    out = along.cross(UP)
    length = (b - a).length
    bays = round(length / 3.1)
    step = length / bays
    floor = height / 6
    center = (a + b) / 2
    detail.box("Terracotta", center + out * 0.045 + UP * (height / 2), along, length, 0.08, height)
    for i in range(6):
        sill = i * floor + 0.64
        detail.box("Spandrel", center + out * 0.12 + UP * (sill - 0.55), along, length, 0.15, 0.18)
        for k in range(bays):
            base = a + along * ((k + 0.5) * step) + UP * (sill + (floor - 1.1) / 2)
            detail.box("Bronze", base + out * 0.12, along, step * 0.72, 0.12, floor - 1.1)
            detail.pane("Atrium glass", base + out * 0.21, along, step * 0.72 - 0.24, floor - 1.36)
            detail.box("Bronze", base + out * 0.22, along, 0.062, 0.05, floor - 1.36)


def waterfront(detail, a, b, height, library):
    along = (b - a).normalized()
    out = along.cross(UP)
    length = (b - a).length
    bays = round(length / 1.35)
    step = length / bays
    floors = 4 if library else 3
    floor = height / floors
    for k in range(bays):
        base = a + along * ((k + 0.5) * step)
        for j in range(floors):
            color = "Pale glass" if (k * 3 + j) % 7 < 2 else "Lagoon glass"
            detail.pane(color, base + out * 0.105 + UP * ((j + 0.5) * floor), along, step, floor)
        trim = "Champagne" if library or k % 3 == 0 else "Roof trim"
        detail.box(
            trim,
            base - along * (step / 2) + out * 0.14 + UP * (height / 2),
            along,
            0.32 if library else 0.12,
            0.26,
            height,
        )
    for j in range(floors + 1):
        detail.box(
            "Roof trim",
            (a + b) / 2 + out * 0.16 + UP * max(0.15, j * floor),
            along,
            length + 0.14,
            0.32,
            0.26 if j < floors else 0.48,
        )


def enhance(collection, anchor, rings):
    key = anchor["building"]
    if key not in ("77986-0", "77961-0", "77962-0", "77963-0"):
        return
    outline = [Vector((x, y, 0)) for x, y in rings[0]]
    detail = Detail()
    if key == "77986-0":
        # Keep the modeled south wing. Align the tower with the opposite courtyard wall.
        rings.append(clock(detail, (outline[3] - outline[2]).normalized(), collection, anchor))
        for i, a in enumerate(outline):
            if i != 6:
                teaching(detail, a, outline[(i + 1) % len(outline)], anchor["height"])
    else:
        # Waterfront outlines run clockwise. Reverse each bay to face the shore.
        for i, a in enumerate(outline):
            waterfront(detail, outline[(i + 1) % len(outline)], a, anchor["height"], key == "77963-0")
    detail.link(collection, anchor)
