"""Build the original character bust in Blender 5.1. No input files required."""
from math import cos, exp, pi, sin, sqrt
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector

OUTPUT = Path(__file__).resolve().with_name("studio")
bpy.ops.wm.read_factory_settings(use_empty=True)
rng = Random(42)
parts = {}

# Work in portrait coordinates: +x right, +y down, +depth toward the viewer.
# Group surfaces by independently editable part, with per-vertex paint.
def grid(part, columns, rows, sample):
    points, faces, colors = parts.setdefault(part, ([], [], []))
    for j in range(rows + 1):
        for i in range(columns + 1):
            pos, color = sample(i / columns, j / rows)
            if i and j:
                n = len(points)
                faces.append((n-columns-2, n-columns-1, n, n-1))
            points.append(Vector(pos))
            colors.append(color)


def mix(a, b, t):
    return tuple(x + (y-x)*t for x, y in zip(a, b))


def oval(part, center, size, color):
    def sample(u, v):
        a, b = u*2*pi, (v-.5)*pi
        unit = (sin(a)*cos(b), sin(b), cos(a)*cos(b))
        return [x+r*t for x, r, t in zip(center, size, unit)], color
    grid(part, 40, 22, sample)


def curve(path, t):
    a, b, c, d = path
    s = 1-t
    return a*s**3 + b*3*t*s*s + c*3*t*t*s + d*t**3


def stroke(part, controls, width, color, taper=True):
    path = list(map(Vector, controls))

    def sample(u, t):
        delta = curve(path, t+.001) - curve(path, t-.001)
        axis = Vector((-delta.y, delta.x, 0)).normalized()
        r = width * (sin(pi*t)**.56 if taper else 1)
        return curve(path, t) + axis*((2*u-1)*r), color
    grid(part, 2, 32, sample)


ink = (38, 26, 43)
skin = (255, 222, 205)
shadow = (209, 141, 132)
navy = (26, 31, 53)
aqua = (40, 212, 228)
silver = (193, 213, 234)


def dome(y):
    # Elliptical skull, narrowing below the cheekbones.
    top = sqrt(max(.0001, 1-((min(y, 405)-405)/337)**2))
    jaw = max(0, (y-542)/315)
    return 282 * top * max(.0001, 1-jaw**1.48)**.59


def plane(x, y):
    return sqrt(max(0, 1-(x/dome(y))**2))


def relief(x, y):
    bridge = exp(-(x/38)**2 - ((y-593)/88)**2)
    tip = exp(-(x/29)**2 - ((y-648)/30)**2)
    lips = exp(-(x/82)**2 - ((y-724)/33)**2)
    return 39*bridge + 31*tip + 13*lips


def front(x, y):
    return 300*plane(x, y)**.64 + relief(x, y) - max(0, y-735)**2*.0035


def face(u, v):
    y = 69 + v*787
    a = (u-.5)*2*pi
    x = sin(a)*dome(y)
    if cos(a) > 0:
        d = front(x, y)
    else:
        d = cos(a)*318*min(1, dome(y)/253)
    # Bring the jawline forward under the chin.
    lift = max(0, (y-615)/241)**2
    d += (1-max(0, cos(a))**.64)*234*lift
    blush = .32*exp(-((abs(x)-157)/85)**2-((y-564)/47)**2)
    socket = .38*exp(-((abs(x)-120)/90)**2-((y-483)/36)**2)
    tone = navy if y < 215 else mix(skin, shadow, blush+socket+.09*(1-abs(cos(a))))
    return (x, y, d), tone


def feature(part, x0, x1, height, thickness, color, depth=4):
    def sample(t, v):
        x = x0 + (x1-x0)*t
        y = height(t) + (2*v-1)*thickness*sin(pi*t)**.53
        return (x, y, front(x, y)+depth), color
    grid(part, 50, 4, sample)


def eye(side):
    def sample(t, v):
        x = 57 + t*145
        y = 518 - 26*t + (v-.5)*38*sin(pi*t)**.76
        r = ((x-122)/29)**2 + ((y-500)/31)**2
        color = mix((162, 126, 135), (255, 248, 242), min(1, v*2.3))
        if r < 1:
            color = mix((12, 31, 59), aqua, v)
            if r > .83 or r < .17:
                color = (13, 36, 58)
            if (x-116)**2 + (y-497)**2 < 15:
                color = (255, 255, 255)
        return (x*side, y, front(x, y)+6), color

    grid("Eyes", 120, 30, sample)
    feature("Eyes", side*55, side*215, lambda t: 518-29*t-20*sin(pi*t), 6.4, ink, 9)
    feature("Eyes", side*58, side*204, lambda t: 518-26*t+19*sin(pi*t), 2.2, (91, 50, 60), 8)
    feature("Eyes", side*69, side*193, lambda t: 497-18*t-14*sin(pi*t), 1.8, (142, 80, 77))
    feature("Brows", side*37, side*207, lambda t: 484-36*t-10*sin(pi*t), 10, ink)
    feature("Face", side*10, side*30, lambda t: 665-4*t-4*sin(pi*t), 1.9, (161, 87, 79))


grid("Face", 160, 128, face)
for side in [-1, 1]:
    eye(side)
    oval("Face", (266*side, 561, 42), (50, 81, 37), (249, 197, 173))
    oval("Face", (280*side, 558, 66), (24, 51, 19), (206, 131, 122))
feature("Lips", -74, 74, lambda t: 716+9*sin(pi*t), 9, (236, 156, 144))
feature("Lips", -78, 78, lambda t: 715+9*sin(pi*t), 2.2, (101, 48, 55), 7)
feature("Lips", -20, 20, lambda t: 731, 1.5, (255, 227, 213), 8)


def lock(controls, width, streak=False):
    path = list(map(Vector, controls))
    brightness = rng.uniform(.83, 1.18)

    def sample(u, t):
        p = curve(path, t)
        direction = (curve(path, t+.001)-curve(path, t-.001)).normalized()
        axis = direction.cross(Vector((p.x*.002, -.35, 1))).normalized()
        normal = axis.cross(direction)
        a = u*2*pi
        w = width * (.005 + (.65 + sin(pi*t)**.75)*(1-t)**.88)
        p += w*(axis*cos(a) + normal*.37*sin(a))
        shine = max(0, sin(a)) * (.38 + .48*exp(-((t-.44)/.085)**2) + .19*sin(45*a)**2)
        color = mix((12, 14, 27), (67, 78, 125), shine*brightness)
        if streak and .175 < u < .23:
            color = mix((9, 68, 103), aqua, sin(pi*t))
        return p, color
    grid("Hair", 32, 34, sample)


oval("Hair", (0, 325, -67), (337, 375, 338), navy)
oval("Hair", (0, 446, -152), (304, 301, 252), navy)
for side in [-1, 1]:
    for i in range(2, 13):
        a = i*pi/13
        x, d = side*sin(a), cos(a)
        lock([(90*x, 81, 93*d), (367*x, 79, 367*d),
              (360*x, 468, 328*d), (x*310, 665-317*d, 302*d)], 75)
    for i in range(5):
        y = i*85
        lock([(60, 154, 124), (side*170, -178+y, 206),
              (side*290, 258+y, 214), (side*(392+67*sin(i*1.7)), 104+y+48*cos(i*2), 156)], 64-i*6)
    lock([(side*221, 244, 168), (side*349, 411, 182),
          (side*270, 615, 181), (side*310, 689, 78)], 42)
    lock([(side*209, 202, 222), (side*309, 450, 265),
          (side*235, 593, 275), (side*169, 651, 280)], 36)
    lock([(side*218, 204, 228), (side*287, 410, 245),
          (side*209, 577, 283), (side*136, 598, 316)], 30)
    lock([(74, 242, 281), (side*158, -52, 327),
          (side*237, 454, 318), (side*410, 397, 204)], 59, True)

lock([(85, 243, 276), (-45, -58, 308), (-155, 309, 378), (-312, 431, 221)], 70)
lock([(94, 231, 270), (-62, -34, 320), (-127, 384, 359), (-204, 461, 290)], 58)
lock([(90, 233, 307), (0, 60, 366), (-118, 498, 357), (59, 578, 345)], 67)
lock([(55, 161, 289), (113, 289, 360), (19, 536, 365), (-103, 597, 319)], 44)
lock([(85, 250, 314), (178, 102, 337), (211, 390, 339), (124, 467, 344)], 34)
lock([(88, 208, 328), (-12, 73, 398), (-97, 363, 374), (-33, 478, 367)], 24)
lock([(89, 195, 294), (72, -30, 289), (-171, 39, 344), (-296, 367, 321)], 23, True)
lock([(65, 181, 332), (-96, 30, 303), (-165, 540, 358), (-267, 550, 278)], 14)
lock([(86, 212, 306), (236, 61, 327), (192, 346, 339), (297, 388, 288)], 24)
lock([(53, 203, 327), (-65, 224, 383), (72, 445, 376), (-21, 523, 377)], 14)
lock([(73, 169, 276), (3, -106, 211), (-256, -106, 204), (-240, 102, 246)], 14)


def shell(part, profile, color, gap=0):
    for a, b in zip(profile, profile[1:]):
        def surface(angle, v, offset=0):
            y, width, depth = mix(a, b, v)
            return ((width+offset)*sin(angle), y, (depth+offset)*cos(angle))

        def sample(u, v):
            return surface(gap + u*(2*pi-2*gap), v), color
        grid(part, 96, 4, sample)
        if part not in ("Shirt", "Jacket"):
            continue

        # Place trim on the very same elliptical sections used for the garment.
        for side in [-1, 1]:
            def trim(u, v):
                width = a[1] + (b[1]-a[1])*v
                return surface(side*(gap + u*(16 if gap else 6)/width), v, 3), silver
            grid("Piping" if gap else "Trim", 3, 4, trim)
            if part == "Jacket" and a[0] >= 1148:
                def strap(u, v):
                    return surface(side*(1.07 + .085*u), v, 6), navy
                grid("Piping", 4, 4, strap)
            if part == "Jacket" and a[0] == 1148:
                def stripe(u, v):
                    return surface(side*(.59 + u*.51), .03 + u*.70 + v*.09, 4), aqua
                grid("Piping", 24, 2, stripe)


shell("Neck", [(623, 151, 146), (929, 164, 166)], (232, 171, 150))
shell("Shirt", [(841, 178, 194), (862, 184, 193), (998, 185, 198),
                (1050, 316, 228), (1183, 691, 285), (1290, 736, 313), (1410, 745, 325),
                (1720, 632, 320), (2040, 500, 265)], navy)
shell("Jacket", [(813, 415, 338), (982, 361, 365), (1148, 703, 375),
                 (1260, 783, 388), (1390, 799, 389), (1680, 742, 364), (2050, 573, 353)], (42, 48, 71), .54)
shell("Piping", [(812, 417, 340), (824, 414, 342)], silver, .54)
shell("Trim", [(841, 180, 195), (852, 183, 197)], (70, 79, 94))
oval("Trim", (0, 907, 203), (15, 42, 10), silver)
oval("Jewel", (269, 619, 89), (10, 13, 9), silver)
stroke("Jewel", [(269, 620, 88), (271, 638, 93), (273, 661, 102), (273, 688, 103)], 3, silver, False)
for size, color, depth in [(1, silver, 105), (.65, navy, 111), (.44, aqua, 117)]:
    grid("Jewel", 2, 2, lambda u, v: ((273+(u-.5)*40*size*(1-abs(2*v-1)), 704+(v-.5)*92*size, depth), color))


def world(p):
    return (p.x/3200, -p.z/3200, (5880-p.y)/3200)


def morph(name, p):
    x, y, d = p
    if name == "Jaw":
        p.x += x*.12*exp(-((y-697)/72)**2)
    elif name == "Chin":
        p.y += 25*exp(-((y-856)/58)**2)
    elif name == "Bridge":
        p.z += 24*exp(-(x/46)**2-((y-624)/76)**2)*max(0, d/350)
    elif name == "EyeSize":
        p.y += .38*(y-505)
    elif name == "Tilt":
        p.y -= .14*(abs(x)-120)
    elif name == "Blink":
        p.y = 518-26*(abs(x)-57)/145
    elif name == "Smile":
        p.y -= 9*(x/78)**2
    elif name == "Shoulders":
        p.x += x*.12*exp(-((y-1350)/320)**2)
    elif name == "Torso":
        p.x += x*.14*exp(-((y-1710)/275)**2)
    return p


mat = bpy.data.materials.new("Paint")
shader = mat.node_tree.nodes.get("Principled BSDF")
paint = mat.node_tree.nodes.new("ShaderNodeVertexColor")
paint.layer_name = "Paint"
mat.node_tree.links.new(paint.outputs["Color"], shader.inputs["Base Color"])
shader.inputs["Roughness"].default_value = 1
for part, (points, faces, colors) in parts.items():
    mesh = bpy.data.meshes.new(part)
    mesh.from_pydata([world(p) for p in points], [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    attr = mesh.color_attributes.new(name="Paint", type="BYTE_COLOR", domain="POINT")
    for i, rgb in enumerate(colors):
        attr.data[i].color_srgb = (*[c/255 for c in rgb], 1)
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(part, mesh)
    bpy.context.collection.objects.link(obj)
    keys = {"Face": ["Jaw", "Chin", "Bridge"], "Eyes": ["EyeSize", "Tilt", "Blink"],
            "Lips": ["Smile"]}.get(part, [])
    if part in ("Shirt", "Jacket", "Piping", "Trim"):
        keys = ["Shoulders", "Torso"]
    if keys:
        obj.shape_key_add(name="Basis")
        for key in keys:
            target = obj.shape_key_add(name=key, from_mix=False)
            target.slider_min = -1
            for i, p in enumerate(points):
                target.data[i].co = world(morph(key, p.copy()))

bpy.ops.wm.save_as_mainfile(filepath=str(OUTPUT.with_suffix(".blend")))
bpy.ops.export_scene.gltf(filepath=str(OUTPUT.with_suffix(".glb")), export_animations=False,
                          export_vertex_color="ACTIVE", export_morph=True)
