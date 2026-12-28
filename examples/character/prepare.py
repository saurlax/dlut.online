"""Bake customization keys on the Kenji and Mei Rocketbox variants in Blender."""
from math import exp
from pathlib import Path

import bpy

ROOT = Path(__file__).resolve().parents[2] / "assets/characters/rocketbox"


def add_keys(obj, names):
    if not obj.data.shape_keys:
        obj.shape_key_add(name="Basis")
    return [obj.shape_key_add(name=name, from_mix=False).data for name in names]


def face(obj, female):
    jaw, chin, eyes, spacing, nose, mouth = add_keys(obj, (
        "Face_Jaw", "Face_Chin", "Face_Eyes", "Face_Spacing", "Face_Nose", "Face_Mouth"))
    # Bind-space landmarks in metres, calibrated separately for each source mesh.
    eye, tip, lips, base, depth = ((1.610, 1.578, 1.545, 1.516, .071) if female
                                   else (1.683, 1.649, 1.610, 1.579, .144))
    for i, vertex in enumerate(obj.data.vertices):
        x, y, z = vertex.co
        front = max(0, min(1, (.09 - depth - y) / .05))

        def region(cx, cz, width, height):
            return front * exp(-((abs(x) - cx) / width)**2 - ((z - cz) / height)**2)

        orbit = region(.032, eye, .026, .018)
        jaw[i].co.x += .16 * x * region(.052, lips, .044, .035)
        chin[i].co.z -= .008 * region(0, base, .035, .021)
        eyes[i].co.z += .32 * (z - eye) * orbit
        spacing[i].co.x += .003 * max(-1, min(1, x / .014)) * orbit
        nose[i].co.y -= .007 * region(0, tip + .009, .014, .024)
        mouth[i].co.x += .18 * x * region(.018, lips, .024, .015)


def fit(obj, female):
    # Use the same continuous displacement field across skin and garment seams.
    shoulders, chest, waist, hips = add_keys(obj, (
        "Body_Shoulders", "Body_Chest", "Body_Waist", "Body_Hips"))
    for i, vertex in enumerate(obj.data.vertices):
        x, y, z = vertex.co
        z /= .94 if female else 1
        torso = max(0, min(1, (.25 - abs(x)) / .08))
        shoulders[i].co.x += .11 * x * exp(-((z - 1.42) / .22)**2)
        chest[i].co.y += .15 * y * torso * exp(-((z - 1.31) / .13)**2)
        waist[i].co.x += .14 * x * torso * exp(-((z - 1.09) / .15)**2)
        hips[i].co.x += .10 * x * torso * exp(-((z - .93) / .18)**2)


for name, source in (("Kenji", "kenji_formal"), ("Mei", "mei_casual")):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(ROOT / (source + ".glb")))
    rig = next(obj for obj in bpy.context.scene.objects if obj.type == "ARMATURE")
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    for obj in rig.children:
        if obj.type != "MESH":
            continue
        obj.select_set(True)
        if obj.name == "Body":
            face(obj, name == "Mei")
        if obj.name not in ("Hair", "Shoes"):
            fit(obj, name == "Mei")
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / (name + ".blend")))
    bpy.ops.export_scene.gltf(filepath=str(ROOT / (name + ".glb")), use_selection=True,
                              export_animation_mode="ACTIONS", export_morph=True,
                              export_copyright="Copyright (c) 2020 Microsoft, MIT")
