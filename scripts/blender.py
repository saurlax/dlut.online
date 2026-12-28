"""Export each self-contained campus from Blender into the build staging directory."""
import hashlib
import json
import runpy
import struct
import subprocess
import sys
from itertools import groupby
from math import ceil
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
PACKER = ROOT / "node_modules/gltfpack/cli.js"


def share_images(path):
    raw = path.read_bytes()
    length = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20:20 + length])
    binary = raw[28 + length:]
    images = doc.get("images", [])
    if not images:
        return
    # gltfpack 1.3 emits image views first, followed by meshopt-compressed views.
    views = doc["bufferViews"]
    for index, image in enumerate(images):
        view = views[index]
        start = view.get("byteOffset", 0)
        if image["bufferView"] != index:
            raise ValueError(f"Unexpected image layout in {path}")
        data = binary[start:start + view["byteLength"]]
        name = hashlib.sha256(data).hexdigest() + "." + image["mimeType"].split("/")[1]
        texture = path.parent / "textures" / name
        texture.parent.mkdir(exist_ok=True)
        if not texture.exists():
            texture.write_bytes(data)
        del image["bufferView"]
        image["uri"] = "textures/" + name
    doc["bufferViews"] = views[len(images):]
    streams = [v["extensions"]["EXT_meshopt_compression"] for v in doc["bufferViews"]]
    cut = min(stream["byteOffset"] for stream in streams)
    for stream in streams:
        stream["byteOffset"] -= cut
    for accessor in doc["accessors"]:
        accessor["bufferView"] -= len(images)
    doc["buffers"][0]["byteLength"] -= cut
    binary = binary[cut:]
    header = json.dumps(doc, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    path.write_bytes(struct.pack("<4sIII4s", b"glTF", 2, 28 + len(header) + len(binary),
                                 len(header), b"JSON") + header +
                     struct.pack("<I4s", len(binary), b"BIN\x00") + binary)


def terrain(scene, project, width, height):
    ground = scene.objects["Ground"]
    materials = [m["surface"] for m in ground.data.materials]
    grid = bytearray([materials.index("outside")]) * (width * height)

    def paint(points, material, *, overlay=False):
        # Intersect each polygon with the centers of one-meter rows.
        edges = list(zip(points[-1:] + points[:-1], points))
        rows = [ceil(z - 0.5) for _, z in points]
        for row in range(max(0, min(rows)), min(height, max(rows))):
            z = row + 0.5
            hits = sorted(ceil(x0 + (z - z0) * (x1 - x0) / (z1 - z0) - 0.5)
                          for (x0, z0), (x1, z1) in edges if (z0 > z) != (z1 > z))
            for a, b in zip(hits[::2], hits[1::2]):
                left, right = max(0, a), min(width, b)
                start, end = row * width + left, row * width + right
                if overlay:
                    # Preserve water, existing paths and the map's campus outline.
                    for i in range(start, end):
                        if materials[grid[i]] in ("grass", "woodland"):
                            grid[i] = material
                elif left < right:
                    grid[start:end] = bytes([material]) * (right - left)

    vertices = [project(ground.matrix_world @ v.co) for v in ground.data.vertices]
    for face in ground.data.polygons:
        paint([vertices[i] for i in face.vertices], face.material_index)

    # Derive the map and grass exclusion from the same evaluated surfaces as the GLB.
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in scene.objects:
        if "road_surface" not in obj:
            continue
        material = materials.index(obj["road_surface"])
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        vertices = [project(evaluated.matrix_world @ v.co) for v in mesh.vertices]
        for face in mesh.polygons:
            if face.normal.z > 0:
                paint([vertices[i] for i in face.vertices], material, overlay=True)
        evaluated.to_mesh_clear()

    runs = []
    for material, cells in groupby(grid):
        runs.extend((sum(1 for _ in cells), material))
    return materials, runs


def export_building(collection, anchor, output):
    key = anchor["building"]
    if not key or Path(key).name != key:
        raise ValueError(f"Invalid building ID: {key}")
    near = output / f"{key}.glb"
    raw = output.parent / "raw.glb" if anchor["lod"] else near
    # The client places the building at its map position.
    anchor.location.x = anchor.location.y = 0
    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(filepath=str(raw), export_format="GLB", collection=collection.name,
                              export_yup=True, export_cameras=False, export_lights=False, export_apply=True)
    if not anchor["lod"]:
        return dict(file=near.name)
    medium = output / f"{key}.mid.glb"
    for path, options in [(near, []), (medium, ["-si", "0.2", "-se", "0.00035", "-sp"])]:
        subprocess.run(["node", str(PACKER), "-i", str(raw), "-o", str(path),
                        "-c", "-km", "-vp", "16", *options], check=True)
        share_images(path)
    raw.unlink()
    return dict(file=medium.name, detail=near.name)


def collision_mesh(scene, width, height, floors):
    import numpy as np

    ox, oz = scene["offset"]
    graph = bpy.context.evaluated_depsgraph_get()
    # Keep surfaces in reach of the ground or a modeled walking surface.
    spans = []
    if "Terraces" in scene.collection.children:
        for obj in scene.collection.children["Terraces"].objects:
            points = [obj.matrix_world @ v.co for v in obj.data.vertices]
            spans.append((min(v.x for v in points)-ox-1, max(v.x for v in points)-ox+1,
                          -max(v.y for v in points)-oz-1, -min(v.y for v in points)-oz+1,
                          max(v.z for v in points)+2))
    for f in floors:
        xs, zs, ys = f[::3], f[1::3], f[2::3]
        spans.append((min(xs)-1, max(xs)+1, min(zs)-1, max(zs)+1, max(ys)+2))
    for group in ("Buildings", "Scenery", "Horizon"):
        for obj in scene.collection.children[group].all_objects:
            if obj.type != "MESH" or not obj.get("walk_collision", True):
                continue
            evaluated = obj.evaluated_get(graph)
            mesh = evaluated.data
            vertices = np.empty((len(mesh.vertices), 3), dtype=np.float32)
            mesh.vertices.foreach_get("co", vertices.ravel())
            matrix = np.asarray(evaluated.matrix_world)
            vertices = vertices @ matrix[:3, :3].T + matrix[:3, 3]
            vertices = vertices * [1, -1, 1] - [ox, oz, 0]
            faces = np.empty((len(mesh.loop_triangles), 3), dtype=np.int32)
            mesh.loop_triangles.foreach_get("vertices", faces.ravel())
            triangles = vertices[faces]
            x0, z0, y0 = triangles.min(axis=1).T
            x1, z1, y1 = triangles.max(axis=1).T
            keep = (x1 >= 0) & (x0 <= width) & (z1 >= 0) & (z0 <= height) & (y1 > .32)
            reach = y0 < 2
            if not len(triangles):
                continue
            xmin, xmax, zmin, zmax = x0.min(), x1.max(), z0.min(), z1.max()
            for left, right, top, bottom, ceiling in spans:
                if xmax >= left and xmin <= right and zmax >= top and zmin <= bottom:
                    reach |= (x1 >= left) & (x0 <= right) & (z1 >= top) & (z0 <= bottom) & (y0 < ceiling)
            selected = triangles[keep & reach].reshape(-1, 9).round(4)
            yield from selected.tolist()


def export(campus, output):
    bpy.ops.wm.open_mainfile(filepath=str(ROOT / "campuses" / f"{campus}.blend"),
                             load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    if scene["campus"] != campus or bpy.data.libraries or any(
            i.source == "FILE" and not i.packed_file for i in bpy.data.images):
        raise ValueError(f"Check {campus}.blend campus ID, local libraries and packed images")
    width, height = scene["grid"]
    ox, oz = scene["offset"]

    def project(point):
        return [round(point.x - ox, 4), round(-point.y - oz, 4)]

    materials, runs = terrain(scene, project, width, height)
    # Read world coordinates before export_building moves each anchor to the origin.
    floors = []
    for obj in scene.objects:
        if not obj.get("walkable"):
            continue
        vertices = [obj.matrix_world @ v.co for v in obj.data.vertices]
        for triangle in obj.data.loop_triangles:
            a, b, c = (vertices[i] for i in triangle.vertices)
            if (b - a).cross(c - a).normalized().z >= 0.7:
                floors.append([value for v in (a, b, c) for value in (*project(v), round(v.z, 4))])
    groups = scene.collection.children
    markers = groups["Landmarks"].objects
    spawn = project(markers["Spawn"].matrix_world.translation)
    landmarks = [[o.name, *project(o.matrix_world.translation)]
                 for o in sorted(markers, key=lambda obj: obj.get("order", -1)) if o.name != "Spawn"]
    plants = []
    for obj in groups["Vegetation"].objects:
        for v in obj.data.vertices:
            point = obj.matrix_world @ v.co
            x, z = project(point)
            plant = dict(x=x - obj["width"] / 2, depth=z, prototype=obj.name,
                         width=obj["width"], height=obj["height"])
            if point.z:
                plant["elevation"] = round(point.z, 4)
            plants.append(plant)
    collision = list(collision_mesh(scene, width, height, floors)) if scene.get("mesh_collision") else None
    buildings, extra = [], []
    models = output / "models"
    models.mkdir(parents=True)
    if campus == "panjin":
        enhance = runpy.run_path(str(ROOT / "scripts/panjin.py"))["enhance"]
    for collection in groups["Buildings"].children:
        anchor, = [o for o in collection.objects if "building" in o]
        matrix = anchor.matrix_world.copy()
        x, z = project(matrix.translation)
        local = json.loads(anchor["rings"])
        if campus == "panjin":
            enhance(collection, anchor, local)
        rings = [[project(matrix @ Vector((u, v, 0))) for u, v in ring]
                 for ring in local]
        end = 1 + anchor["holes"]
        extra.extend(dict(footprint=r) for r in rings[end:])
        files = export_building(collection, anchor, models)
        buildings.append(dict(x=x, z=z, height=anchor["height"] * matrix.to_scale().z,
                              footprint=rings[0], holes=rings[1:end], **files))
    scenery = []
    if "Scenery" in groups:
        for collection in groups["Scenery"].children:
            anchor, = [o for o in collection.objects if "building" in o]
            x, z = project(anchor.matrix_world.translation)
            for ring in json.loads(anchor.get("obstacles", "[]")):
                extra.append(dict(footprint=[project(anchor.matrix_world @ Vector((u, v, 0))) for u, v in ring]))
            files = export_building(collection, anchor, models)
            item = dict(x=x, z=z, radius=anchor["radius"], **files)
            if "surface" in anchor:
                item["surface"] = anchor["surface"]
            if "castShadow" in anchor:
                item["castShadow"] = bool(anchor["castShadow"])
            scenery.append(item)
    data = dict(width=width, height=height, spawn=spawn, landmarks=landmarks, scenery=scenery,
                materials=materials, materialRuns=runs, buildings=buildings, plants=plants,
                extra=extra, attribution=scene["attribution"])
    if collision is not None:
        data["collision"] = collision
    if floors:
        data["floors"] = floors
    if "Terraces" in groups:
        data["terraces"] = []
        for obj in groups["Terraces"].objects:
            points = [obj.matrix_world @ v.co for v in obj.data.vertices]
            data["terraces"].append(dict(x=sorted({project(v)[0] for v in points}),
                                         z=sorted({project(v)[1] for v in points}),
                                         height=max(v.z for v in points)))
    if "Lamps" in groups:
        data["lamps"] = [project(obj.matrix_world.translation) for obj in groups["Lamps"].objects]
    if "Horizon" in groups:
        raw = output / "background.glb"
        bpy.ops.export_scene.gltf(filepath=str(raw), export_format="GLB", collection="Horizon",
                                  export_yup=True, export_apply=True)
        subprocess.run(["node", str(PACKER), "-i", str(raw), "-o", str(models / "horizon.glb"),
                        "-c", "-vp", "16", "-si", "0.55", "-se", "0.0002"], check=True)
        raw.unlink()
        data["horizon"] = dict(x=-ox, z=-oz, file="horizon.glb")
    (output / "scene.json").write_text(json.dumps(data, separators=(",", ":")), encoding="utf8")


destination, *campuses = sys.argv[sys.argv.index("--") + 1:]
for campus in campuses:
    export(campus, Path(destination) / campus)
