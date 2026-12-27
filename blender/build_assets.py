"""
Drift Kings 3D — Blender asset pipeline (headless).
Run:  blender -b --python blender/build_assets.py
Builds (a) a high-poly widebody drift car: subdiv/bevel body + cabin, wide
fenders, big dual-element rear wing, front splitter, roll cage + bucket
seats visible through tinted glass, detailed wheels (96x32 torus tyres,
tread blocks, 10-spoke rims, drilled brake discs, calipers), emissive
head/tail lights, quad exhausts, mirrors, neon livery stripe — Principled
PBR clearcoat paint (material "Paint_Clearcoat", recolored at runtime),
glass, carbon, chrome.
(b) an arena set piece: grandstand with 14 tiered seat rows + roof/truss,
floodlight towers with emissive lamp arrays, neon gate arch, red/white
barriers, cones, skyline towers with emissive windows.
Exports public/models/drift_car.glb (100k+ tris, modifiers applied),
drift_car_lod.glb (subdiv level 1, for Performance tier / far LOD) and
drift_arena.glb; saves blender/drift_kings.blend; renders
docs/blender-render.png with Cycles CPU, 64 samples, denoised, 1280x720.
"""
import bpy, math, os, random
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
random.seed(11)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---------------- materials (Principled PBR) ----------------
def mat(name, color, metallic=0.0, roughness=0.5, emission=None, e_strength=1.0,
        clearcoat=0.0, alpha=1.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Alpha"].default_value = alpha
    for key in ("Coat Weight", "Clearcoat"):
        if key in bsdf.inputs: bsdf.inputs[key].default_value = clearcoat
    if emission:
        for key in ("Emission Color", "Emission"):
            if key in bsdf.inputs: bsdf.inputs[key].default_value = (*emission, 1)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = e_strength
    return m

PAINT   = mat("Paint_Clearcoat", (0.62, 0.01, 0.10), metallic=0.25, roughness=0.28, clearcoat=1.0)
LIVERY  = mat("LiveryNeon", (0.30, 0.0, 0.12), emission=(1.0, 0.08, 0.45), e_strength=2.6, roughness=0.35)
GLASS   = mat("Glass", (0.010, 0.035, 0.075), metallic=0.1, roughness=0.05, clearcoat=1.0, alpha=0.42)
CARBON  = mat("Carbon", (0.012, 0.012, 0.016), metallic=0.55, roughness=0.42)
BLACK   = mat("TrimBlack", (0.010, 0.010, 0.013), metallic=0.4, roughness=0.55)
CHROME  = mat("Chrome", (0.75, 0.80, 0.88), metallic=1.0, roughness=0.14)
TYRE    = mat("Tyre", (0.006, 0.006, 0.008), roughness=0.92)
RIM     = mat("Rim", (0.06, 0.07, 0.09), metallic=0.95, roughness=0.26)
DISC    = mat("BrakeDisc", (0.42, 0.46, 0.52), metallic=1.0, roughness=0.34)
CALIPER = mat("Caliper", (0.85, 0.02, 0.05), roughness=0.4)
HEAD    = mat("Headlight", (0.8, 0.92, 1.0), emission=(0.65, 0.85, 1.0), e_strength=6.0)
TAIL    = mat("Taillight", (0.25, 0.0, 0.02), emission=(1.0, 0.03, 0.08), e_strength=5.0)
CAGE    = mat("RollCage", (0.85, 0.55, 0.02), metallic=0.6, roughness=0.35)
SEAT    = mat("BucketSeat", (0.015, 0.015, 0.03), roughness=0.8)
HARNESS = mat("Harness", (0.02, 0.25, 0.75), roughness=0.7)
ASPHALT = mat("WetAsphalt", (0.016, 0.018, 0.024), metallic=0.08, roughness=0.16)
CONCRETE= mat("Concrete", (0.10, 0.11, 0.13), roughness=0.85)
ROOFM   = mat("StandRoof", (0.03, 0.04, 0.07), metallic=0.5, roughness=0.45)
STEEL   = mat("Steel", (0.16, 0.19, 0.24), metallic=0.9, roughness=0.38)
FACADE  = mat("Facade", (0.020, 0.025, 0.045), roughness=0.85)
WIN_W   = mat("WindowWarm", (0.4, 0.22, 0.05), emission=(1.0, 0.62, 0.25), e_strength=2.6)
WIN_C   = mat("WindowCool", (0.05, 0.15, 0.3), emission=(0.35, 0.75, 1.0), e_strength=2.2)
NEON_P  = mat("NeonPink", (0.3, 0.0, 0.12), emission=(1.0, 0.08, 0.45), e_strength=7.0)
NEON_C  = mat("NeonCyan", (0.0, 0.15, 0.25), emission=(0.0, 0.8, 1.0), e_strength=7.0)
NEON_Y  = mat("NeonGold", (0.3, 0.18, 0.0), emission=(1.0, 0.72, 0.05), e_strength=6.0)
FLOOD   = mat("FloodLamp", (0.9, 0.95, 1.0), emission=(0.85, 0.93, 1.0), e_strength=9.0)
BAR_R   = mat("BarrierRed", (0.55, 0.015, 0.03), roughness=0.5)
BAR_W   = mat("BarrierWhite", (0.75, 0.78, 0.82), roughness=0.5)
CONE_M  = mat("ConeOrange", (0.85, 0.22, 0.01), roughness=0.6)
SEAT_MATS = [mat("SeatRed", (0.45, 0.02, 0.04), roughness=0.75),
             mat("SeatBlue", (0.02, 0.08, 0.45), roughness=0.75),
             mat("SeatTeal", (0.0, 0.35, 0.38), roughness=0.75),
             mat("SeatGold", (0.65, 0.38, 0.02), roughness=0.75)]

# ---------------- primitive helpers ----------------
def finish(obj, material=None, subdiv=0, bevel=0.0, smooth=True):
    if material: obj.data.materials.append(material)
    if bevel > 0:
        mod = obj.modifiers.new("Bevel", 'BEVEL'); mod.width = bevel; mod.segments = 5
        mod.limit_method = 'ANGLE'
        mod.show_viewport = False  # enabled before export/render (build speed)
    if subdiv > 0:
        mod = obj.modifiers.new("Subdiv", 'SUBSURF')
        mod.levels = subdiv; mod.render_levels = subdiv
        mod.show_viewport = False
    if smooth and obj.type == 'MESH':
        for p in obj.data.polygons: p.use_smooth = True
    return obj

# fast shared-mesh cubes for the thousands of seats/windows/blocks: creating
# them via bpy.ops re-evaluates the whole depsgraph every call (minutes).
_cube_templates = {}
def _cube_template(material):
    key = material.name if material else 'none'
    if key not in _cube_templates:
        verts = [(-.5,-.5,-.5),(.5,-.5,-.5),(.5,.5,-.5),(-.5,.5,-.5),
                 (-.5,-.5,.5),(.5,-.5,.5),(.5,.5,.5),(-.5,.5,.5)]
        faces = [(0,1,2,3),(7,6,5,4),(0,4,5,1),(1,5,6,2),(2,6,7,3),(3,7,4,0)]
        mesh = bpy.data.meshes.new(f"Cube_{key}")
        mesh.from_pydata(verts, [], faces); mesh.update()
        if material: mesh.materials.append(material)
        _cube_templates[key] = mesh
    return _cube_templates[key]

def cube(name, loc, scale, material, subdiv=0, bevel=0.0, rot=(0, 0, 0)):
    if bevel == 0 and subdiv == 0:
        o = bpy.data.objects.new(name, _cube_template(material))
        o.location = loc; o.scale = scale; o.rotation_euler = rot
        scene.collection.objects.link(o)
        return o
    bpy.ops.mesh.primitive_cube_add(location=loc, rotation=rot)
    o = bpy.context.object; o.name = name; o.dimensions = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(o, material, subdiv, bevel)

def cyl(name, loc, radius, depth, material, verts=40, rot=(0, 0, 0), bevel=True):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth,
                                        location=loc, rotation=rot)
    o = bpy.context.object; o.name = name
    return finish(o, material, bevel=min(0.012, radius * 0.3) if bevel else 0.0)

def torus(name, loc, major, minor, material, rot=(0, 0, 0), major_seg=80, minor_seg=24):
    bpy.ops.mesh.primitive_torus_add(major_radius=major, minor_radius=minor,
        major_segments=major_seg, minor_segments=minor_seg, location=loc, rotation=rot)
    o = bpy.context.object; o.name = name
    return finish(o, material)

def sphere(name, loc, radius, material, scale=(1, 1, 1), seg=28):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=max(10, seg * 2 // 3),
                                         radius=radius, location=loc)
    o = bpy.context.object; o.name = name; o.scale = scale
    return finish(o, material)

def tube(name, p1, p2, radius, material, verts=20):
    a, b = Vector(p1), Vector(p2)
    mid = (a + b) / 2; d = b - a
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=d.length, location=mid)
    o = bpy.context.object; o.name = name
    o.rotation_mode = 'QUATERNION'
    o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
    return finish(o, material, bevel=min(0.008, radius * 0.3))

def text_mesh(name, body, loc, size, material, rot=(math.radians(90), 0, 0)):
    bpy.ops.object.text_add(location=loc, rotation=rot)
    o = bpy.context.object; o.name = name
    o.data.body = body; o.data.size = size; o.data.extrude = 0.07
    o.data.align_x = 'CENTER'; o.data.align_y = 'CENTER'
    bpy.ops.object.convert(target='MESH')
    o = bpy.context.object; o.name = name
    if material: o.data.materials.append(material)
    return o

# ============================ CAR (front = +X, up = +Z) ============================
car_parts = []
def add(o): car_parts.append(o); return o

body = cube("Body", (0, 0, 0.58), (4.95, 1.90, 0.74), PAINT, subdiv=3, bevel=0.20)
for v in body.data.vertices:
    t = (v.co.x + 2.47) / 4.95                        # 0 rear -> 1 nose
    v.co.y *= 1.0 - 0.15 * max(0.0, t - 0.72) / 0.28  # nose taper
    v.co.y *= 1.0 + 0.05 * max(0.0, 0.30 - t) / 0.30  # wide rear haunches
    if v.co.z > 0: v.co.z -= 0.22 * max(0.0, t - 0.55) / 0.45   # hood slope
    if v.co.z > 0: v.co.z += 0.07 * max(0.0, 0.22 - t) / 0.22   # ducktail deck
add(body)
cabin = cube("CabinGlass", (-0.20, 0, 1.16), (2.35, 1.46, 0.70), GLASS, subdiv=3, bevel=0.17)
for v in cabin.data.vertices:
    t = (v.co.x + 1.17) / 2.35
    if v.co.z > 0: v.co.y *= 0.80
    v.co.z -= 0.32 * max(0.0, t - 0.62) / 0.38        # windshield rake
    v.co.z -= 0.24 * max(0.0, 0.30 - t) / 0.30        # rear glass rake
add(cabin)
add(cube("Roof", (-0.32, 0, 1.50), (1.10, 1.00, 0.06), PAINT, subdiv=2, bevel=0.03))
add(cube("RoofStripe", (-0.32, 0, 1.545), (1.12, 0.30, 0.02), LIVERY))
# hood stripe + vents
add(cube("HoodStripe", (1.45, 0, 0.845), (1.55, 0.34, 0.025), LIVERY, rot=(0, math.radians(6), 0)))
for side in (1, -1):
    for i in range(5):
        add(cube("HoodVent", (1.05 + i * 0.11, side * 0.48, 0.90 - i * 0.012),
                 (0.05, 0.34, 0.02), BLACK, rot=(0, math.radians(6), 0)))
    # livery side stripe + door handle + crease
    add(cube("SideStripe", (-0.15, side * 0.955, 0.62), (3.1, 0.02, 0.13), LIVERY,
             rot=(0, math.radians(-2.5), 0)))
    add(cube("DoorHandle", (-0.45, side * 0.95, 0.92), (0.20, 0.03, 0.035), CHROME, bevel=0.012))
    add(cube("SideSkirt", (0, side * 0.94, 0.22), (2.2, 0.10, 0.15), CARBON, bevel=0.035))
    add(cube("Mirror", (0.78, side * 1.02, 1.13), (0.21, 0.08, 0.13), PAINT, subdiv=2, bevel=0.03))
    add(tube("MirrorStalk", (0.80, side * 0.80, 1.06), (0.78, side * 0.99, 1.11), 0.018, PAINT))
# wide fender flares (boxed bolt-on look: torus + rivets)
for wx in (1.55, -1.55):
    for side in (1, -1):
        add(torus("FenderFlare", (wx, side * 0.93, 0.42), 0.485, 0.075, CARBON,
                  rot=(math.radians(90), 0, 0), major_seg=80, minor_seg=24))
        for i in range(7):
            a = math.radians(15 + i * 25)
            add(sphere("FlareRivet", (wx + math.cos(a) * 0.545, side * 0.995,
                                      0.42 + math.sin(a) * 0.545), 0.016, CHROME, seg=12))
# front: splitter + fences + rods, grille, intakes, lights
add(cube("Splitter", (2.38, 0, 0.16), (0.70, 1.92, 0.07), CARBON, bevel=0.03))
for side in (1, -1):
    add(cube("SplitterFence", (2.52, side * 0.88, 0.26), (0.42, 0.03, 0.16), CARBON, bevel=0.012))
    add(tube("SplitterRod", (2.62, side * 0.55, 0.19), (2.44, side * 0.55, 0.44), 0.012, CHROME))
    add(cube("Intake", (2.42, side * 0.65, 0.38), (0.18, 0.48, 0.24), BLACK, bevel=0.04))
    add(cube("HeadlightHousing", (2.34, side * 0.57, 0.73), (0.36, 0.56, 0.18), BLACK, subdiv=2, bevel=0.05))
    for i in range(3):
        add(sphere("HeadlightLens", (2.50, side * (0.42 + i * 0.15), 0.73), 0.055, HEAD, scale=(0.55, 1, 1)))
        add(torus("LensRing", (2.51, side * (0.42 + i * 0.15), 0.73), 0.058, 0.010, CHROME,
                  rot=(0, math.radians(90), 0), major_seg=36, minor_seg=10))
    add(cube("DRL", (2.49, side * 0.57, 0.845), (0.05, 0.50, 0.035), HEAD, bevel=0.012))
for i in range(7):
    add(cube("GrilleSlat", (2.50, 0, 0.38 + i * 0.045), (0.04, 1.05, 0.028), CHROME))
add(torus("TowHook", (2.56, -0.30, 0.26), 0.045, 0.012, CALIPER, rot=(0, math.radians(90), 0),
          major_seg=32, minor_seg=10))
# rear: light bar, diffuser+fins, quad exhausts, big dual-element wing
add(cube("LightBar", (-2.46, 0, 0.86), (0.08, 1.56, 0.11), TAIL, subdiv=2, bevel=0.035))
for i in range(9):
    add(cube("TailSegment", (-2.51, -0.64 + i * 0.16, 0.86), (0.03, 0.11, 0.055), TAIL))
add(cube("Diffuser", (-2.34, 0, 0.30), (0.46, 1.62, 0.22), CARBON, bevel=0.04))
for i in range(7):
    add(cube("DiffuserFin", (-2.40, -0.60 + i * 0.20, 0.28), (0.42, 0.025, 0.21), CARBON,
             rot=(0, math.radians(-13), 0)))
for side in (1, -1):
    for off in (0.42, 0.62):
        add(cyl("Exhaust", (-2.52, side * off, 0.36), 0.058, 0.26, CHROME, verts=36,
                rot=(0, math.radians(90), 0)))
        add(cyl("ExhaustInner", (-2.65, side * off, 0.36), 0.045, 0.02, BLACK, verts=28,
                rot=(0, math.radians(90), 0), bevel=False))
    add(cube("WingStand", (-2.10, side * 0.44, 1.18), (0.34, 0.05, 0.42), CARBON, bevel=0.02,
             rot=(0, math.radians(16), 0)))
    add(cube("Endplate", (-2.26, side * 0.92, 1.46), (0.62, 0.03, 0.34), CARBON, bevel=0.015,
             rot=(0, math.radians(-9), 0)))
    add(cube("EndplateStripe", (-2.26, side * 0.94, 1.52), (0.56, 0.012, 0.07), LIVERY,
             rot=(0, math.radians(-9), 0)))
add(cube("WingMain", (-2.26, 0, 1.48), (0.54, 1.88, 0.055), CARBON, subdiv=2, bevel=0.02,
         rot=(0, math.radians(-9), 0)))
add(cube("WingFlap", (-2.40, 0, 1.38), (0.34, 1.80, 0.045), CARBON, bevel=0.015,
         rot=(0, math.radians(-18), 0)))
add(cube("WingStripe", (-2.24, 0, 1.515), (0.50, 0.30, 0.02), LIVERY, rot=(0, math.radians(-9), 0)))

# interior: tub, bucket seats, dash, wheel, roll cage (seen through glass)
add(cube("InteriorTub", (-0.15, 0, 0.78), (2.1, 1.30, 0.30), BLACK, bevel=0.06))
add(cube("Dash", (0.72, 0, 1.02), (0.34, 1.28, 0.20), BLACK, subdiv=2, bevel=0.05))
add(cube("DashScreen", (0.56, 0, 1.08), (0.03, 0.42, 0.20), NEON_C))
for side in (1, -1):
    add(cube("BucketSeatBase", (-0.42, side * 0.36, 0.86), (0.55, 0.52, 0.14), SEAT, subdiv=2, bevel=0.05))
    add(cube("BucketSeatBack", (-0.68, side * 0.36, 1.12), (0.14, 0.54, 0.62), SEAT, subdiv=2,
             bevel=0.05, rot=(0, math.radians(-14), 0)))
    for off in (-0.13, 0.13):
        add(cube("Harness", (-0.60, side * 0.36 + off, 1.14), (0.03, 0.09, 0.52), HARNESS,
                 rot=(0, math.radians(-14), 0)))
add(torus("SteeringWheel", (0.48, 0.36, 1.06), 0.17, 0.022, BLACK,
          rot=(0, math.radians(72), 0), major_seg=48, minor_seg=14))
add(tube("SteeringColumn", (0.66, 0.36, 1.00), (0.50, 0.36, 1.05), 0.025, STEEL))
# roll cage: main hoop, front hoop, roof bars, door bars, rear stays, dash bar
cage_pts = [
    ((-0.72, -0.58, 0.80), (-0.72, -0.58, 1.42)), ((-0.72, 0.58, 0.80), (-0.72, 0.58, 1.42)),
    ((-0.72, -0.58, 1.42), (-0.72, 0.58, 1.42)),
    ((0.62, -0.58, 0.82), (0.40, -0.55, 1.40)), ((0.62, 0.58, 0.82), (0.40, 0.55, 1.40)),
    ((0.40, -0.55, 1.40), (0.40, 0.55, 1.40)),
    ((-0.72, -0.58, 1.42), (0.40, -0.55, 1.40)), ((-0.72, 0.58, 1.42), (0.40, 0.55, 1.40)),
    ((-0.72, -0.58, 1.42), (0.40, 0.55, 1.40)),   # roof diagonal
    ((-0.72, -0.60, 0.95), (0.60, -0.60, 0.95)), ((-0.72, 0.60, 0.95), (0.60, 0.60, 0.95)),
    ((-0.72, -0.58, 1.40), (-1.55, -0.55, 0.85)), ((-0.72, 0.58, 1.40), (-1.55, 0.55, 0.85)),
    ((0.58, -0.58, 1.05), (0.58, 0.58, 1.05)),     # dash bar
    ((-0.72, -0.58, 1.10), (-0.72, 0.58, 1.10)),   # harness bar
]
for p1, p2 in cage_pts:
    add(tube("RollCage", p1, p2, 0.028, CAGE, verts=18))

# wheels: names carry corner suffix _FL/_FR/_RL/_RR for runtime spin/steer
def wheel(wx, side, corner, rear):
    cy = side * 0.88
    minor = 0.135 if rear else 0.115
    major = 0.40 - minor
    add(torus(f"Tyre_{corner}", (wx, cy, 0.40), major, minor, TYRE,
              rot=(math.radians(90), 0, 0), major_seg=96, minor_seg=32))
    for i in range(40):  # tread blocks
        a = i / 40 * math.tau
        add(cube(f"Tread_{corner}_{i}", (wx + math.cos(a) * 0.402, cy, 0.40 + math.sin(a) * 0.402),
                 (0.055, minor * 1.55, 0.028), TYRE, rot=(0, -a + math.radians(90), 0)))
    add(cyl(f"RimBarrel_{corner}", (wx, cy, 0.40), 0.265, 0.22, RIM, verts=64,
            rot=(math.radians(90), 0, 0)))
    add(torus(f"RimLip_{corner}", (wx, cy + side * 0.11, 0.40), 0.262, 0.022, CHROME,
              rot=(math.radians(90), 0, 0), major_seg=72, minor_seg=16))
    add(cyl(f"BrakeDisc_{corner}", (wx, cy + side * 0.02, 0.40), 0.205, 0.03, DISC, verts=64,
            rot=(math.radians(90), 0, 0)))
    for i in range(18):  # drilled holes
        a = i / 18 * math.tau; r = 0.145 if i % 2 else 0.175
        add(cyl(f"DiscHole_{corner}_{i}", (wx + math.cos(a) * r, cy + side * 0.04, 0.40 + math.sin(a) * r),
                0.011, 0.034, BLACK, verts=10, rot=(math.radians(90), 0, 0), bevel=False))
    add(cube(f"Caliper_{corner}", (wx + 0.15, cy + side * 0.05, 0.47), (0.10, 0.08, 0.19), CALIPER, bevel=0.02))
    for i in range(10):  # split-5 spokes
        a = i / 10 * math.tau
        add(cube(f"Spoke_{corner}_{i}", (wx + math.cos(a) * 0.135, cy + side * 0.10, 0.40 + math.sin(a) * 0.135),
                 (0.05, 0.055, 0.24), RIM, bevel=0.014, rot=(0, -a + math.radians(90), 0)))
    add(cyl(f"Hub_{corner}", (wx, cy + side * 0.10, 0.40), 0.062, 0.08, RIM, verts=32,
            rot=(math.radians(90), 0, 0)))
    for i in range(5):
        a = i / 5 * math.tau
        add(cyl(f"Lug_{corner}_{i}", (wx + math.cos(a) * 0.038, cy + side * 0.145, 0.40 + math.sin(a) * 0.038),
                0.013, 0.03, CHROME, verts=6, rot=(math.radians(90), 0, 0), bevel=False))
wheel(1.55, 1, "FL", False); wheel(1.55, -1, "FR", False)
wheel(-1.55, 1, "RL", True); wheel(-1.55, -1, "RR", True)

# ============================ ARENA SET PIECE ============================
arena_parts = []
def aadd(o): arena_parts.append(o); return o

# grandstand: 14 tiered rows, seats, roof + truss + columns, fascia sign
GS_Y = 62
for row in range(14):
    y = GS_Y + row * 1.55; z = 1.2 + row * 0.92
    aadd(cube("StandTier", (0, y, z - 0.45), (92, 1.7, 0.9), CONCRETE))
    for s in range(44):
        if random.random() < 0.16: continue  # empty seats
        x = -44 + s * 2.05
        aadd(cube("Seat", (x, y, z + 0.28), (0.95, 0.85, 0.95), random.choice(SEAT_MATS)))
aadd(cube("StandBase", (0, GS_Y - 2.2, 2.2), (94, 1.2, 4.4), CONCRETE, bevel=0.08))
aadd(cube("StandWall", (0, GS_Y + 14 * 1.55 + 1.2, 8), (94, 1.0, 16), CONCRETE))
for i in range(9):
    x = -44 + i * 11
    aadd(cyl("RoofColumn", (x, GS_Y + 21.5, 10.5), 0.32, 21, STEEL, verts=24))
    aadd(tube("RoofTruss", (x, GS_Y + 21.5, 20.6), (x, GS_Y - 3.5, 17.2), 0.16, STEEL, verts=16))
    aadd(tube("RoofTrussDiag", (x, GS_Y + 12, 15.5), (x, GS_Y - 3.5, 17.2), 0.09, STEEL, verts=12))
roof = cube("StandRoof", (0, GS_Y + 9.5, 18.9), (96, 27, 0.45), ROOFM, subdiv=2, bevel=0.12,
            rot=(math.radians(7.5), 0, 0))
aadd(roof)
aadd(cube("Fascia", (0, GS_Y - 3.9, 16.2), (96, 0.5, 2.6), BLACK, bevel=0.06))
aadd(text_mesh("StandSign", "DRIFT KINGS ARENA", (0, GS_Y - 4.35, 16.2), 2.05, NEON_P))
aadd(cube("FasciaStrip", (0, GS_Y - 4.2, 14.75), (96, 0.18, 0.22), NEON_C))
# VIP boxes strip under roof
for i in range(12):
    aadd(cube("VipBox", (-41.8 + i * 7.6, GS_Y + 20.6, 13.6), (6.6, 0.4, 2.6),
              WIN_W if i % 2 else WIN_C))

# floodlight towers flanking the stand
def floodlight(x, y):
    aadd(cyl("FloodPole", (x, y, 13), 0.42, 26, STEEL, verts=28))
    aadd(cube("FloodBase", (x, y, 0.8), (2.4, 2.4, 1.6), CONCRETE, bevel=0.1))
    for dx, dy in ((1.6, 1.6), (-1.6, 1.6), (1.6, -1.6), (-1.6, -1.6)):
        aadd(tube("FloodBrace", (x, y, 7), (x + dx, y + dy, 0.4), 0.09, STEEL, verts=12))
    aadd(cube("FloodHead", (x, y - 0.5, 26.6), (5.6, 0.5, 2.9), BLACK, bevel=0.08,
              rot=(math.radians(18), 0, 0)))
    for r in range(3):
        for c in range(6):
            aadd(cube("FloodLamp", (x - 2.3 + c * 0.92, y - 0.82, 25.75 + r * 0.92),
                      (0.72, 0.18, 0.72), FLOOD, rot=(math.radians(18), 0, 0)))
floodlight(-52, 44); floodlight(52, 44)

# neon gate arch (foreground set piece; runtime places more gates)
for side in (1, -1):
    aadd(cyl("GatePillar", (side * 7, 18, 3.4), 0.34, 6.8, STEEL, verts=28))
    aadd(cube("GateBase", (side * 7, 18, 0.45), (1.5, 1.5, 0.9), CONCRETE, bevel=0.08))
    aadd(cube("GatePillarStrip", (side * 7, 17.6, 3.4), (0.16, 0.1, 6.2), NEON_C))
aadd(torus("GateArch", (0, 18, 0), 7.0, 0.20, NEON_P, rot=(0, math.radians(90), 0),
           major_seg=96, minor_seg=20))
aadd(torus("GateArchInner", (0, 18, 0), 6.45, 0.09, NEON_C, rot=(0, math.radians(90), 0),
           major_seg=96, minor_seg=14))
aadd(text_mesh("GateSign", "DRIFT GATE", (0, 17.55, 7.55), 1.05, NEON_Y))

# barriers + cones (foreground row)
for i in range(16):
    aadd(cube("Barrier", (-33 + i * 4.4, 9.5, 0.5), (4.2, 0.9, 1.0),
              BAR_R if i % 2 else BAR_W, bevel=0.09))
for i in range(14):
    x = -30 + i * 4.6 + random.uniform(-1, 1); y = random.uniform(-6, 4)
    bpy.ops.mesh.primitive_cone_add(vertices=36, radius1=0.30, radius2=0.05, depth=0.78,
                                    location=(x, y, 0.39))
    cone = bpy.context.object; cone.name = "Cone"; aadd(finish(cone, CONE_M))
    aadd(cyl("ConeStripe", (x, y, 0.42), 0.185, 0.16, BAR_W, verts=36, bevel=False))
    aadd(cube("ConeBase", (x, y, 0.03), (0.62, 0.62, 0.06), CONE_M))

# skyline towers behind grandstand with emissive windows + neon slabs + beacons
x = -105
while x < 105:
    w = random.uniform(11, 19); d = random.uniform(10, 16); h = random.uniform(34, 82)
    y = 102 + random.uniform(0, 22)
    aadd(cube("Tower", (x + w / 2, y, h / 2), (w, d, h), FACADE, bevel=0.08))
    cols = int(w // 1.9); rows = int(h // 3.0)
    for r in range(rows):
        for c in range(cols):
            if random.random() < 0.40:
                aadd(cube("Window", (x + 1.1 + c * 1.9, y - d / 2 - 0.06, 2.2 + r * 3.0),
                          (1.15, 0.1, 1.7), WIN_W if random.random() < 0.6 else WIN_C))
    if random.random() < 0.6:
        aadd(cube("NeonSlab", (x + w / 2, y - d / 2 - 0.25, random.uniform(12, h - 6)),
                  (w * 0.72, 0.22, 2.6), random.choice([NEON_P, NEON_C, NEON_Y]), bevel=0.05))
    aadd(sphere("Beacon", (x + w / 2, y, h + 0.7), 0.32, TAIL, seg=16))
    aadd(cyl("Antenna", (x + w / 2, y, h + 2.6), 0.07, 5.2, STEEL, verts=10, bevel=False))
    x += w + random.uniform(2.5, 6)

# ground for render only (not exported)
bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=150, depth=0.1, location=(0, 30, -0.06))
ground = bpy.context.object; ground.name = "RenderGround"; finish(ground, ASPHALT)
ring = torus("RenderRing", (0, 0, 0.03), 13.5, 0.09, NEON_C, major_seg=128, minor_seg=12)
ring.scale.z = 0.35

# ---------------- lights / world / camera ----------------
world = bpy.data.worlds.new("Night"); scene.world = world; world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs[0].default_value = (0.008, 0.014, 0.040, 1); bg.inputs[1].default_value = 0.6

def light(name, typ, loc, energy, color, rot=(0, 0, 0)):
    ld = bpy.data.lights.new(name, typ); ld.energy = energy; ld.color = color
    o = bpy.data.objects.new(name, ld); o.location = loc; o.rotation_euler = rot
    scene.collection.objects.link(o); return o
light("Moon", 'SUN', (-40, -30, 80), 1.5, (0.55, 0.7, 1.0), (math.radians(50), 0, math.radians(-35)))
light("NeonPinkGlow", 'POINT', (-12, 14, 7), 1200, (1.0, 0.1, 0.45))
light("NeonCyanGlow", 'POINT', (14, 10, 6), 1000, (0.0, 0.75, 1.0))
for sx in (-52, 52):  # floodlight spots aimed at the car
    sp = light("FloodSpot", 'SPOT', (sx, 43, 26), 260000, (0.85, 0.93, 1.0))
    sp.data.spot_size = math.radians(38); sp.data.spot_blend = 0.6
    d = Vector((0, 0, 0.6)) - sp.location
    sp.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
light("HeadlightBeam", 'SPOT', (2.7, 0, 0.8), 700, (0.8, 0.9, 1.0),
      (math.radians(88), 0, math.radians(90)))

cam_data = bpy.data.cameras.new("Cam"); cam_data.lens = 40
cam = bpy.data.objects.new("Cam", cam_data); scene.collection.objects.link(cam)
cam.location = (11.6, -13.8, 3.9)
direction = Vector((-0.6, 9.0, 2.4)) - cam.location
cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
scene.camera = cam

# ---------------- save / export / render ----------------
print(f"[Blender] built {len(car_parts)} car parts, {len(arena_parts)} arena parts", flush=True)
for o in car_parts + arena_parts:  # modifiers were hidden during build
    for m in o.modifiers: m.show_viewport = True
os.makedirs(os.path.join(ROOT, "public", "models"), exist_ok=True)
os.makedirs(os.path.join(ROOT, "docs"), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "blender", "drift_kings.blend"))

def export_glb(objects, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects: o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB',
                              use_selection=True, export_apply=True, export_yup=True)

def tri_count(objects):
    deps = bpy.context.evaluated_depsgraph_get()
    total = 0
    for o in objects:
        if o.type != 'MESH': continue
        ev = o.evaluated_get(deps)
        mesh = ev.to_mesh(); mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles); ev.to_mesh_clear()
    return total

print(f"[Blender] car triangles (subdiv applied): {tri_count(car_parts):,}")
print(f"[Blender] arena triangles: {tri_count(arena_parts):,}")
export_glb(car_parts, os.path.join(ROOT, "public", "models", "drift_car.glb"))
export_glb(arena_parts, os.path.join(ROOT, "public", "models", "drift_arena.glb"))
# LOD car: drop subdiv to level 1, export, restore
subdivs = [(o, m) for o in car_parts for m in o.modifiers if m.type == 'SUBSURF']
saved = [(m, m.levels, m.render_levels) for _, m in subdivs]
for _, m in subdivs: m.levels = 1; m.render_levels = 1
bevels = [m for o in car_parts for m in o.modifiers if m.type == 'BEVEL']
for m in bevels: m.show_viewport = False  # LOD drops bevel segments too
print(f"[Blender] car LOD triangles: {tri_count(car_parts):,}")
export_glb(car_parts, os.path.join(ROOT, "public", "models", "drift_car_lod.glb"))
for m, lv, rv in saved: m.levels = lv; m.render_levels = rv
for m in bevels: m.show_viewport = True

scene.render.engine = 'CYCLES'
scene.cycles.samples = 64
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.02
scene.cycles.use_denoising = True
scene.cycles.denoiser = 'OPENIMAGEDENOISE'
scene.cycles.device = 'CPU'
scene.render.resolution_x = 1280; scene.render.resolution_y = 720
scene.view_settings.view_transform = 'AgX'
scene.render.filepath = os.path.join(ROOT, "docs", "blender-render.png")
bpy.ops.render.render(write_still=True)
print("[Blender] done: .blend + GLBs + render written")
