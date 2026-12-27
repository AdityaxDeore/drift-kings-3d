"""
Drift Kings v2 — Blender car factory.
Six distinct high-poly cars built as smooth lofted surfaces
(per-car cross-section key tables -> Catmull-Rom sampled stations -> subdivision),
EXACT boolean wheel arches, detailed wheels / interiors / aero / lights / kit.
Adapted from ../neon-velocity-3d/blender/build_cars.py (mid-engine supercars) to
front-engine coupes/sedans, a fastback muscle car, a GT3, a hatch and a boxy SUV.
Inspired silhouettes only; no logos, blank plates.

Space: +X front, +Y left, +Z up, ground z=0.
Outputs: public/models/car_<id>.glb (Draco), blender/cars.blend,
         blender/cars_report.json, docs/blender-cars-lineup.png
Run: blender -b --python blender/build_cars.py [-- --only coupe] [--no-render] [--samples 32]
"""
import bpy, bmesh, math, os, sys, json
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "models")
os.makedirs(OUT, exist_ok=True)
os.makedirs(os.path.join(ROOT, "docs"), exist_ok=True)
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ONLY = argv[argv.index("--only") + 1].split(",") if "--only" in argv else None
RENDER = "--no-render" not in argv
SAMPLES = int(argv[argv.index("--samples") + 1]) if "--samples" in argv else 40
RENDER_ONLY = "--render-only" in argv
ANGLE = float(argv[argv.index("--angle") + 1]) if "--angle" in argv else -38.0
RES = float(argv[argv.index("--res") + 1]) if "--res" in argv else 1.0
RENDER_OUT = argv[argv.index("--out") + 1] if "--out" in argv else os.path.join(ROOT, "docs", "blender-cars-lineup.png")

# ---------------------------------------------------------------- materials
def mat(name, color, rough=0.5, metal=0.0, clearcoat=0.0, alpha=1.0, emission=None, estr=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = clearcoat
        bsdf.inputs["Coat Roughness"].default_value = 0.05
    bsdf.inputs["Alpha"].default_value = alpha
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1)
        bsdf.inputs["Emission Strength"].default_value = estr
    if alpha < 1:
        if hasattr(m, 'surface_render_method'):
            m.surface_render_method = 'BLENDED'
        else:
            m.blend_method = 'BLEND'
    return m

M = {}
def build_materials():
    M['Carbon']    = mat('Carbon', (0.015, 0.015, 0.018), 0.40, 0.35, 0.7)
    M['Glass']     = mat('Glass', (0.03, 0.05, 0.07), 0.05, 0.9, 1.0, alpha=0.40)
    M['DarkTrim']  = mat('DarkTrim', (0.02, 0.02, 0.025), 0.6, 0.2)
    M['Plastic']   = mat('Plastic', (0.035, 0.035, 0.038), 0.78, 0.0)
    M['Grille']    = mat('Grille', (0.008, 0.008, 0.01), 0.85, 0.1)
    M['Chrome']    = mat('Chrome', (0.88, 0.89, 0.92), 0.08, 1.0)
    M['MetalDark'] = mat('MetalDark', (0.14, 0.15, 0.17), 0.35, 1.0)
    M['Tire']      = mat('Tire', (0.014, 0.014, 0.016), 0.92, 0.0)
    M['Brake']     = mat('Brake', (0.42, 0.43, 0.45), 0.35, 1.0)
    M['LightFront']= mat('LightFront', (0.78, 0.86, 1.0), 0.12, 0.3, 1.0, emission=(0.8, 0.9, 1.0), estr=2.4)
    M['LightAmber']= mat('LightAmber', (0.9, 0.45, 0.02), 0.2, 0.2, 1.0, emission=(1.0, 0.45, 0.02), estr=1.6)
    M['LightRear'] = mat('LightRear', (0.45, 0.0, 0.02), 0.18, 0.3, 1.0, emission=(1.0, 0.03, 0.05), estr=2.6)
    M['LensClear'] = mat('LensClear', (0.6, 0.7, 0.8), 0.04, 0.9, 1.0, alpha=0.32)
    M['Reflector'] = mat('Reflector', (0.7, 0.72, 0.75), 0.15, 1.0)
    M['Interior']  = mat('Interior', (0.03, 0.03, 0.035), 0.82, 0.0)
    M['Seat']      = mat('Seat', (0.045, 0.045, 0.055), 0.78, 0.0)
    M['Screen']    = mat('Screen', (0.02, 0.08, 0.14), 0.25, 0.2, 0.5, emission=(0.12, 0.45, 0.85), estr=1.3)
    M['Gauge']     = mat('Gauge', (0.9, 0.9, 0.9), 0.4, 0.0, emission=(1.0, 0.95, 0.85), estr=0.6)
    M['Stripe']    = mat('Stripe', (0.92, 0.92, 0.93), 0.32, 0.3, 1.0)
    M['Exhaust']   = mat('Exhaust', (0.32, 0.29, 0.26), 0.28, 1.0)
    M['Plate']     = mat('Plate', (0.82, 0.83, 0.82), 0.45, 0.1)
    M['Rubber']    = mat('Rubber', (0.02, 0.02, 0.02), 0.9, 0.0)

# ---------------------------------------------------------------- helpers
def clean_scene():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for coll in list(bpy.data.collections):
        bpy.data.collections.remove(coll)

def mesh_obj(name, verts, faces, coll, material=None, face_mats=None, mats=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    obj = bpy.data.objects.new(name, me)
    coll.objects.link(obj)
    if mats:
        for m in mats:
            me.materials.append(m)
        if face_mats:
            for poly, mi in zip(me.polygons, face_mats):
                poly.material_index = mi
    elif material:
        me.materials.append(material)
    for p in me.polygons:
        p.use_smooth = True
    return obj

def catmull(p0, p1, p2, p3, t):
    t2, t3 = t * t, t * t * t
    return tuple(0.5 * ((2 * p1[i]) + (-p0[i] + p2[i]) * t +
                        (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 +
                        (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3) for i in range(len(p1)))

def sample_keys(keys, n):
    """keys: list of tuples, first element = s. Returns n tuples sampled uniformly in s."""
    out = []
    s_lo, s_hi = keys[0][0], keys[-1][0]
    for i in range(n):
        s = s_lo + (s_hi - s_lo) * i / (n - 1)
        j = 0
        while j < len(keys) - 2 and keys[j + 1][0] < s:
            j += 1
        s0, s1 = keys[j][0], keys[j + 1][0]
        t = 0 if s1 == s0 else max(0.0, min(1.0, (s - s0) / (s1 - s0)))
        p0 = keys[max(0, j - 1)][1:]; p1 = keys[j][1:]; p2 = keys[j + 1][1:]
        p3 = keys[min(len(keys) - 1, j + 2)][1:]
        out.append((s,) + catmull(p0, p1, p2, p3, t))
    return out

def loft(name, stations, coll, mats, face_mat_fn=None, cap=True):
    """stations: list of (x, [(y,z),...] closed loop). Builds quad grid + fan caps."""
    verts, faces, face_mats = [], [], []
    nprof = len(stations[0][1])
    for x, prof in stations:
        for (y, z) in prof:
            verts.append((x, y, z))
    for i in range(len(stations) - 1):
        for j in range(nprof):
            j2 = (j + 1) % nprof
            faces.append((i * nprof + j, i * nprof + j2, (i + 1) * nprof + j2, (i + 1) * nprof + j))
            face_mats.append(face_mat_fn(i, j) if face_mat_fn else 0)
    if cap:
        for end, flip in ((0, True), (len(stations) - 1, False)):
            x, prof = stations[end]
            cy = sum(p[0] for p in prof) / nprof
            cz = sum(p[1] for p in prof) / nprof
            ci = len(verts); verts.append((x, cy, cz))
            for j in range(nprof):
                j2 = (j + 1) % nprof
                a, b = end * nprof + j, end * nprof + j2
                faces.append((ci, b, a) if flip else (ci, a, b))
                face_mats.append(face_mat_fn(end, j) if face_mat_fn else 0)
    return mesh_obj(name, verts, faces, coll, mats=mats, face_mats=face_mats)

def half_to_loop(half):
    loop = list(half)
    for (y, z) in reversed(half[1:-1]):
        loop.append((-y, z))
    return loop

def sample_profile(half, n=15):
    keys = [(i / (len(half) - 1),) + tuple(p) for i, p in enumerate(half)]
    pts = [(max(0.0, r[1]), r[2]) for r in sample_keys(keys, n)]
    pts[0] = (0.0, half[0][1]); pts[-1] = (0.0, half[-1][1])
    return pts

def lerp(a, b, t):
    return a + (b - a) * t

def subdiv_apply(obj, levels=2):
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new('subdiv', 'SUBSURF')
    mod.levels = levels; mod.render_levels = levels
    bpy.ops.object.modifier_apply(modifier=mod.name)

def boolean_cut(obj, cutter):
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new('arch', 'BOOLEAN')
    mod.operation = 'DIFFERENCE'; mod.solver = 'EXACT'; mod.object = cutter
    bpy.ops.object.modifier_apply(modifier=mod.name)

def prim(kind, name, coll, material, loc=(0, 0, 0), scale=(1, 1, 1), rot=(0, 0, 0), smooth=None, **kw):
    ops = {'cube': bpy.ops.mesh.primitive_cube_add, 'sphere': bpy.ops.mesh.primitive_uv_sphere_add,
           'cylinder': bpy.ops.mesh.primitive_cylinder_add, 'cone': bpy.ops.mesh.primitive_cone_add,
           'torus': bpy.ops.mesh.primitive_torus_add, 'plane': bpy.ops.mesh.primitive_plane_add}
    ops[kind](location=loc, rotation=rot, **kw)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    coll.objects.link(obj)
    if material:
        obj.data.materials.append(material)
    sm = (kind not in ('cube', 'plane')) if smooth is None else smooth
    for p in obj.data.polygons:
        p.use_smooth = sm
    return obj

def bevel(obj, width=0.02, segments=3):
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new('bev', 'BEVEL')
    mod.width = width; mod.segments = segments
    mod.limit_method = 'ANGLE'
    bpy.ops.object.modifier_apply(modifier=mod.name)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj

def box(name, coll, material, loc, half, rot=(0, 0, 0), bev=0.0, seg=3):
    o = prim('cube', name, coll, material, loc=loc, scale=half, rot=rot)
    if bev > 0:
        bevel(o, bev, seg)
    return o

def tube(name, coll, material, points, radius=0.03, bevel_res=3, cyclic=False, smooth_curve=False):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = radius
    cu.bevel_resolution = bevel_res
    cu.use_fill_caps = True
    if smooth_curve:
        sp = cu.splines.new('NURBS')
        sp.points.add(len(points) - 1)
        for p, co in zip(sp.points, points):
            p.co = (*co, 1)
        sp.use_endpoint_u = True
        sp.order_u = min(4, len(points))
        sp.resolution_u = 8
    else:
        sp = cu.splines.new('POLY')
        sp.points.add(len(points) - 1)
        for p, co in zip(sp.points, points):
            p.co = (*co, 1)
    sp.use_cyclic_u = cyclic
    obj = bpy.data.objects.new(name, cu)
    coll.objects.link(obj)
    if material:
        cu.materials.append(material)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target='MESH')
    obj.select_set(False)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj

def keep_upper(obj, zmin):
    bm = bmesh.new(); bm.from_mesh(obj.data)
    dels = [v for v in bm.verts if (obj.matrix_world @ v.co).z < zmin]
    bmesh.ops.delete(bm, geom=dels, context='VERTS')
    bm.to_mesh(obj.data); bm.free()

def tri_count(objs):
    total = 0
    dg = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.type != 'MESH':
            continue
        me = o.evaluated_get(dg).to_mesh()
        me.calc_loop_triangles()
        total += len(me.loop_triangles)
        o.evaluated_get(dg).to_mesh_clear()
    return total

def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    o = bpy.context.active_object
    o.name = name
    return o

# ---------------------------------------------------------------- car specs
# s: 0 = rear bumper .. 1 = front bumper.  body keys: (s, widthFactor, bottomZ, shoulderZ, topCentreZ)
# cabin keys: (s, widthFactor, roofZ).  roof_s: s-range of the painted roof panel.
CARS = [
 dict(id='coupe', name='Kaze S15', cls='JDM drift coupe', L=4.45, W=1.80, wb=2.53, axle=0.11,
      tireR=0.33, tireWf=0.255, tireWr=0.275, poke=0.035, section='sport', belt=0.88, hood=0.80, nose=0.60, deck=0.92,
      body=[(0.000, 0.86, 0.30, 0.84, 0.85), (0.025, 0.96, 0.20, 0.91, 0.91), (0.090, 1.00, 0.15, 0.93, 0.93),
            (0.200, 1.00, 0.14, 0.92, 0.915), (0.330, 0.97, 0.14, 0.895, 0.885), (0.500, 0.96, 0.14, 0.88, 0.875),
            (0.610, 0.98, 0.14, 0.855, 0.845), (0.760, 1.00, 0.14, 0.805, 0.77), (0.880, 0.98, 0.15, 0.735, 0.70),
            (0.960, 0.90, 0.19, 0.655, 0.64), (1.000, 0.74, 0.27, 0.575, 0.56)],
      cabin=[(0.20, 0.80, 0.91), (0.255, 0.90, 1.06), (0.33, 0.97, 1.215), (0.43, 1.00, 1.275),
             (0.50, 0.98, 1.255), (0.565, 0.91, 1.07), (0.615, 0.80, 0.89)],
      cabinW=0.69, tumble=0.0, roof_s=(0.31, 0.52), pillars=[0.405], roof=1.275,
      paint=(0.80, 0.15, 0.01), accent=(0.03, 0.03, 0.035), rimCol=(0.55, 0.38, 0.14), rimMetal=0.9,
      caliper=(0.75, 0.05, 0.03), rim='dish5', tire='road', seats=2, rhd=True, cage=True, handbrake=True,
      lights='slim', rear='wrap', exhaust='single_big', kit=['overfenders', 'lip', 'ducktail_wing', 'skirts', 'canards_small'],
      gauges='analog', stats=dict(power=0.72, grip=0.70, weight=0.55, drift=0.92, top_kmh=245, mass=1240)),
 dict(id='sedan', name='Ronin Four', cls='drift sedan', L=4.80, W=1.80, wb=2.78, axle=0.11,
      tireR=0.335, tireWf=0.25, tireWr=0.27, poke=0.02, section='sport', belt=0.92, hood=0.84, nose=0.64, deck=0.97,
      body=[(0.000, 0.88, 0.30, 0.90, 0.90), (0.025, 0.97, 0.20, 0.96, 0.96), (0.090, 1.00, 0.15, 0.975, 0.975),
            (0.210, 1.00, 0.14, 0.955, 0.955), (0.340, 0.985, 0.14, 0.935, 0.925), (0.500, 0.975, 0.14, 0.92, 0.915),
            (0.630, 0.99, 0.14, 0.89, 0.88), (0.770, 1.00, 0.14, 0.85, 0.815), (0.890, 0.985, 0.16, 0.78, 0.745),
            (0.965, 0.91, 0.21, 0.70, 0.68), (1.000, 0.76, 0.30, 0.62, 0.60)],
      cabin=[(0.22, 0.82, 0.955), (0.265, 0.92, 1.15), (0.315, 0.98, 1.335), (0.40, 1.00, 1.395),
             (0.50, 0.99, 1.385), (0.565, 0.93, 1.20), (0.63, 0.82, 0.935)],
      cabinW=0.71, tumble=0.25, roof_s=(0.30, 0.535), pillars=[0.415], roof=1.395,
      paint=(0.16, 0.05, 0.30), accent=(0.75, 0.75, 0.78), rimCol=(0.78, 0.79, 0.82), rimMetal=1.0,
      caliper=(0.85, 0.55, 0.02), rim='mesh', tire='road', seats=4, rhd=True, cage=False, handbrake=True,
      lights='rect', rear='rectwide', exhaust='quad', kit=['trunk_lip', 'skirts', 'lip', 'four_doors'],
      gauges='screen', stats=dict(power=0.68, grip=0.66, weight=0.70, drift=0.85, top_kmh=240, mass=1450)),
 dict(id='muscle', name='Outlaw 70', cls='muscle drift', L=4.85, W=1.90, wb=2.75, axle=0.10,
      tireR=0.345, tireWf=0.27, tireWr=0.33, poke=0.02, section='sport', belt=0.90, hood=0.87, nose=0.77, deck=0.93,
      body=[(0.000, 0.94, 0.26, 0.86, 0.86), (0.020, 0.99, 0.18, 0.92, 0.92), (0.080, 1.00, 0.15, 0.94, 0.935),
            (0.200, 1.00, 0.14, 0.935, 0.92), (0.350, 0.975, 0.14, 0.915, 0.90), (0.500, 0.975, 0.14, 0.905, 0.90),
            (0.600, 0.985, 0.14, 0.895, 0.885), (0.750, 0.99, 0.14, 0.885, 0.875), (0.900, 0.99, 0.15, 0.865, 0.855),
            (0.975, 0.97, 0.18, 0.83, 0.82), (1.000, 0.90, 0.24, 0.79, 0.78)],
      cabin=[(0.13, 0.80, 0.925), (0.20, 0.88, 1.04), (0.30, 0.96, 1.20), (0.40, 1.00, 1.29),
             (0.48, 0.99, 1.28), (0.545, 0.93, 1.12), (0.60, 0.82, 0.92)],
      cabinW=0.72, tumble=0.15, roof_s=(0.31, 0.51), pillars=[], roof=1.29,
      paint=(0.02, 0.17, 0.07), accent=(0.92, 0.92, 0.93), rimCol=(0.82, 0.83, 0.86), rimMetal=1.0,
      caliper=(0.05, 0.05, 0.06), rim='dish5', tire='road', seats=4, rhd=False, cage=False, handbrake=True,
      lights='quadround', rear='bar_segmented', exhaust='dual_side', kit=['hood_scoop', 'chrome_bumpers', 'stripes', 'ducktail'],
      gauges='analog', stats=dict(power=0.95, grip=0.58, weight=0.80, drift=0.88, top_kmh=255, mass=1560)),
 dict(id='gt3', name='Apex GT3', cls='GT3-style', L=4.57, W=1.90, wb=2.45, axle=0.11,
      tireR=0.355, tireWf=0.29, tireWr=0.33, poke=0.01, section='sport', belt=0.86, hood=0.77, nose=0.58, deck=0.92,
      body=[(0.000, 0.86, 0.30, 0.84, 0.84), (0.030, 0.96, 0.20, 0.90, 0.90), (0.100, 1.00, 0.14, 0.93, 0.92),
            (0.200, 1.00, 0.12, 0.92, 0.90), (0.340, 0.95, 0.12, 0.88, 0.87), (0.500, 0.93, 0.12, 0.86, 0.86),
            (0.630, 0.97, 0.12, 0.86, 0.84), (0.760, 1.00, 0.12, 0.805, 0.76), (0.880, 0.97, 0.14, 0.715, 0.68),
            (0.960, 0.89, 0.20, 0.63, 0.60), (1.000, 0.74, 0.28, 0.56, 0.54)],
      cabin=[(0.12, 0.78, 0.90), (0.20, 0.89, 1.05), (0.30, 0.97, 1.22), (0.42, 1.00, 1.29),
             (0.50, 0.98, 1.27), (0.575, 0.91, 1.08), (0.63, 0.80, 0.875)],
      cabinW=0.70, tumble=0.0, roof_s=(0.27, 0.53), pillars=[], roof=1.29,
      paint=(0.86, 0.87, 0.88), accent=(0.80, 0.06, 0.04), rimCol=(0.05, 0.05, 0.06), rimMetal=0.85,
      caliper=(0.80, 0.06, 0.04), rim='gt', tire='road', seats=2, rhd=False, cage=True, handbrake=False,
      lights='round', rear='bar', exhaust='center2', kit=['swan_wing', 'splitter', 'canards', 'hood_vents', 'fender_louvers', 'skirts', 'roof_scoop'],
      gauges='screen', stats=dict(power=0.90, grip=0.92, weight=0.50, drift=0.70, top_kmh=290, mass=1430)),
 dict(id='rally', name='Gravel Hatch', cls='rally hatch', L=4.10, W=1.80, wb=2.55, axle=-0.075,
      tireR=0.32, tireWf=0.235, tireWr=0.235, poke=0.0, section='sport', belt=0.98, hood=0.90, nose=0.70, deck=0.98, clear=0.20,
      body=[(0.000, 0.92, 0.34, 0.95, 0.95), (0.020, 0.98, 0.24, 0.985, 0.985), (0.080, 1.00, 0.20, 0.99, 0.99),
            (0.200, 1.00, 0.20, 0.99, 0.985), (0.400, 0.985, 0.20, 0.98, 0.98), (0.550, 0.985, 0.20, 0.975, 0.97),
            (0.640, 0.99, 0.20, 0.96, 0.95), (0.770, 1.00, 0.20, 0.915, 0.885), (0.880, 0.98, 0.21, 0.845, 0.81),
            (0.965, 0.91, 0.26, 0.76, 0.74), (1.000, 0.78, 0.34, 0.68, 0.66)],
      cabin=[(0.012, 0.84, 1.00), (0.035, 0.93, 1.30), (0.085, 0.985, 1.42), (0.30, 1.00, 1.46),
             (0.47, 0.99, 1.44), (0.56, 0.93, 1.25), (0.64, 0.83, 0.995)],
      cabinW=0.72, tumble=0.35, roof_s=(0.07, 0.50), pillars=[0.37, 0.16], roof=1.46,
      paint=(0.02, 0.13, 0.55), accent=(0.95, 0.95, 0.96), rimCol=(0.92, 0.92, 0.93), rimMetal=0.2,
      caliper=(0.85, 0.05, 0.03), rim='rally6', tire='gravel', seats=2, rhd=False, cage=True, handbrake=True,
      lights='rect', rear='vert', exhaust='single_big', kit=['light_pod', 'mudflaps', 'roof_vent', 'roof_spoiler', 'skirts', 'plastic_flares'],
      gauges='analog', stats=dict(power=0.70, grip=0.80, weight=0.45, drift=0.82, top_kmh=215, mass=1230)),
 dict(id='suv', name='Trail Hound', cls='offroad SUV', L=4.55, W=1.95, wb=2.70, axle=0.075,
      tireR=0.42, tireWf=0.30, tireWr=0.30, poke=0.03, section='box', belt=1.30, hood=1.22, nose=1.10, deck=1.30, clear=0.42,
      body=[(0.000, 0.96, 0.52, 1.24, 1.24), (0.015, 0.99, 0.44, 1.29, 1.29), (0.060, 1.00, 0.42, 1.31, 1.31),
            (0.200, 1.00, 0.42, 1.31, 1.30), (0.450, 1.00, 0.42, 1.30, 1.30), (0.620, 1.00, 0.42, 1.295, 1.29),
            (0.690, 1.00, 0.42, 1.275, 1.26), (0.800, 1.00, 0.42, 1.245, 1.23), (0.920, 0.99, 0.42, 1.21, 1.20),
            (0.985, 0.96, 0.46, 1.17, 1.15), (1.000, 0.90, 0.54, 1.12, 1.10)],
      cabin=[(0.012, 0.90, 1.32), (0.022, 0.97, 1.74), (0.055, 1.00, 1.88), (0.40, 1.00, 1.905),
             (0.585, 0.99, 1.88), (0.64, 0.955, 1.62), (0.685, 0.88, 1.31)],
      cabinW=0.86, tumble=1.0, roof_s=(0.04, 0.60), pillars=[0.45, 0.22], roof=1.905,
      paint=(0.95, 0.62, 0.02), accent=(0.03, 0.03, 0.035), rimCol=(0.06, 0.06, 0.065), rimMetal=0.6,
      caliper=(0.25, 0.25, 0.27), rim='beadlock', tire='at', seats=4, rhd=False, cage=False, handbrake=False,
      lights='roundbox', rear='square', exhaust='side_low',
      kit=['roof_rack', 'spare_tire', 'bull_bar', 'snorkel', 'side_steps', 'skid_plate', 'plastic_flares', 'mudflaps'],
      gauges='screen', stats=dict(power=0.62, grip=0.60, weight=0.95, drift=0.68, top_kmh=190, mass=2050)),
]

# ---------------------------------------------------------------- body surface lookup
class Surf:
    def __init__(self, spec):
        self.L, self.HW = spec['L'], spec['W'] / 2
        self.rows = sample_keys(spec['body'], 401)
    def at(self, s):
        s = max(0.0, min(1.0, s))
        f = s * 400; i = min(399, int(f)); t = f - i
        a, b = self.rows[i], self.rows[i + 1]
        return tuple(lerp(a[k], b[k], t) for k in range(5))
    def x(self, s): return (s - 0.5) * self.L
    def hw(self, s): return self.HW * self.at(s)[1]
    def bot(self, s): return self.at(s)[2]
    def sh(self, s): return self.at(s)[3]
    def top(self, s): return self.at(s)[4]

def make_roofz(spec):
    rows = sample_keys(spec['cabin'], 201)
    s0, s1 = rows[0][0], rows[-1][0]
    def f(s):
        s = max(s0, min(s1, s))
        u = (s - s0) / (s1 - s0) * 200; i = min(199, int(u)); t = u - i
        return lerp(rows[i][2], rows[i + 1][2], t)
    return f

def body_stations(spec, n=56):
    W = spec['W'] / 2
    box_ = spec['section'] == 'box'
    stations = []
    for (s, wf, bot, sh, top) in sample_keys(spec['body'], n):
        w = W * wf
        if box_:
            half = [(0.0, bot), (0.70 * w, bot), (0.95 * w, bot + 0.02), (0.995 * w, bot + 0.07),
                    (1.0 * w, bot + (sh - bot) * 0.50), (0.997 * w, sh - 0.06), (0.965 * w, sh - 0.008),
                    (0.86 * w, sh + 0.004), (0.55 * w, top + 0.002), (0.28 * w, top + 0.004), (0.0, top + 0.005)]
        else:
            half = [(0.0, bot), (0.60 * w, bot), (0.90 * w, bot + 0.012), (0.965 * w, bot + 0.07),
                    (0.995 * w, bot + (sh - bot) * 0.45), (1.0 * w, bot + (sh - bot) * 0.72), (0.99 * w, sh - 0.035),
                    (0.955 * w, sh - 0.002), (0.86 * w, sh + 0.012), (0.55 * w, top + 0.002), (0.0, top + 0.008)]
        stations.append(((s - 0.5) * spec['L'], half_to_loop(sample_profile(half, 17))))
    return stations

CABIN_HALF = 15
def cabin_stations(spec, n=44):
    belt, cw, tb = spec['belt'], spec['cabinW'], spec['tumble']
    stations, svals = [], []
    for (s, wf, rz) in sample_keys(spec['cabin'], n):
        w = cw * wf
        h = rz - belt
        sport = [(0.0, belt - 0.06), (0.72 * w, belt - 0.06), (0.98 * w, belt + 0.01), (0.99 * w, belt + h * 0.26),
                 (0.90 * w, belt + h * 0.55), (0.72 * w, rz - h * 0.18), (0.44 * w, rz - 0.010), (0.0, rz)]
        boxy = [(0.0, belt - 0.06), (0.80 * w, belt - 0.06), (0.995 * w, belt + 0.01), (1.0 * w, belt + h * 0.30),
                (0.985 * w, belt + h * 0.62), (0.94 * w, rz - h * 0.07), (0.60 * w, rz - 0.004), (0.0, rz)]
        half = [(lerp(a[0], b[0], tb), lerp(a[1], b[1], tb)) for a, b in zip(sport, boxy)]
        stations.append(((s - 0.5) * spec['L'], half_to_loop(sample_profile(half, CABIN_HALF))))
        svals.append(s)
    return stations, svals

# ---------------------------------------------------------------- wheels
def lathe(name, coll, material, hub, R, TW, prof, seg=96, axis='y'):
    verts, faces = [], []
    for i in range(seg):
        a = i / seg * math.tau
        for (yy, rr) in prof:
            c, s_ = math.cos(a) * R * rr, math.sin(a) * R * rr
            if axis == 'y':
                verts.append((hub[0] + c, hub[1] + yy * TW, hub[2] + s_))
            else:
                verts.append((hub[0] + yy * TW, hub[1] + c, hub[2] + s_))
    np_ = len(prof)
    for i in range(seg):
        i2 = (i + 1) % seg
        for j in range(np_ - 1):
            faces.append((i * np_ + j, i2 * np_ + j, i2 * np_ + j + 1, i * np_ + j + 1))
    return mesh_obj(name, verts, faces, coll, material=material)

TIRE_ROAD = [(-0.50, 0.80), (-0.50, 0.95), (-0.44, 0.995), (-0.20, 1.005), (0.0, 1.01), (0.20, 1.005),
             (0.44, 0.995), (0.50, 0.95), (0.50, 0.80), (0.44, 0.75), (0.30, 0.72), (-0.30, 0.72), (-0.44, 0.75)]
TIRE_AT = [(-0.50, 0.66), (-0.52, 0.80), (-0.50, 0.93), (-0.42, 0.975), (-0.20, 0.985), (0.0, 0.99), (0.20, 0.985),
           (0.42, 0.975), (0.50, 0.93), (0.52, 0.80), (0.50, 0.66), (0.40, 0.60), (-0.40, 0.60)]

def tread_blocks(name, coll, hub, R, TW, kind):
    tv, tf = [], []
    if kind == 'road':
        NB, rows, bh, bl, bw = 44, [(-0.30, 0.5), (0.0, 0.0), (0.30, -0.5)], 0.005, 0.028, 0.12
    elif kind == 'gravel':
        NB, rows, bh, bl, bw = 34, [(-0.33, 0.3), (-0.06, -0.3), (0.20, 0.3), (0.42, -0.3)], 0.010, 0.032, 0.085
    else:  # at
        NB, rows, bh, bl, bw = 30, [(-0.40, 0.0), (-0.14, 0.25), (0.14, -0.25), (0.40, 0.0)], 0.016, 0.050, 0.10
    for i in range(NB):
        for k, (yy, tilt) in enumerate(rows):
            a = (i + (0.5 if k % 2 else 0.0)) / NB * math.tau
            base_r = R * (0.99 if kind == 'at' else 1.008)
            cx, cz = hub[0] + math.cos(a) * base_r, hub[2] + math.sin(a) * base_r
            cy = hub[1] + yy * TW
            r = Vector((math.cos(a), 0, math.sin(a)))
            t = Vector((-math.sin(a), 0, math.cos(a)))
            lat = Vector((0, 1, 0))
            t2 = t * math.cos(tilt) + lat * math.sin(tilt)
            l2 = lat * math.cos(tilt) - t * math.sin(tilt)
            b = len(tv)
            for dr, dt_, dl in [(-1,-1,-1),(-1,1,-1),(-1,1,1),(-1,-1,1),(1,-1,-1),(1,1,-1),(1,1,1),(1,-1,1)]:
                shrink = 0.8 if dr > 0 else 1.0
                p = Vector((cx, cy, cz)) + r * (dr * bh) + t2 * (dt_ * bl * shrink) + l2 * (dl * TW * bw * shrink)
                tv.append(tuple(p))
            tf += [(b, b+1, b+2, b+3), (b+4, b+7, b+6, b+5), (b, b+4, b+5, b+1), (b+1, b+5, b+6, b+2),
                   (b+2, b+6, b+7, b+3), (b+3, b+7, b+4, b)]
        if kind == 'at':  # sidewall lugs both shoulders
            for side in (1, -1):
                a = (i + 0.25) / NB * math.tau
                r = Vector((math.cos(a), 0, math.sin(a))); t = Vector((-math.sin(a), 0, math.cos(a)))
                c = Vector((hub[0], hub[1] + side * TW * 0.50, hub[2])) + r * R * 0.90
                b = len(tv)
                for dr, dt_, dl in [(-1,-1,-1),(-1,1,-1),(-1,1,1),(-1,-1,1),(1,-1,-1),(1,1,-1),(1,1,1),(1,-1,1)]:
                    p = c + r * (dr * R * 0.06) + t * (dt_ * 0.035) + Vector((0, side * (dl + 1) * 0.008, 0))
                    tv.append(tuple(p))
                tf += [(b, b+1, b+2, b+3), (b+4, b+7, b+6, b+5), (b, b+4, b+5, b+1), (b+1, b+5, b+6, b+2),
                       (b+2, b+6, b+7, b+3), (b+3, b+7, b+4, b)]
    o = mesh_obj(name, tv, tf, coll, material=M['Tire'])
    for p in o.data.polygons:
        p.use_smooth = False
    return o

def build_wheel(spec, coll, name, hub, front):
    R = spec['tireR']
    TW = spec['tireWf'] if front else spec['tireWr']
    kind = spec['tire']
    side = 1 if hub[1] > 0 else -1
    rimR = R * (0.55 if kind == 'at' else 0.66 if kind == 'road' else 0.60)
    rimM, calM = M['Rim_' + spec['id']], M['Caliper_' + spec['id']]
    style = spec['rim']
    empty = bpy.data.objects.new(name, None)
    empty.location = hub
    coll.objects.link(empty)
    parts = []
    parts.append(lathe(name + '_tire', coll, M['Tire'], hub, R, TW, TIRE_AT if kind == 'at' else TIRE_ROAD))
    parts.append(tread_blocks(name + '_tread', coll, hub, R, TW, kind))
    face_y = hub[1] + side * TW * 0.44
    dish = 0.06 if style == 'dish5' else 0.025
    spoke_y = face_y - side * dish
    # lip, barrel, inner face
    lip_mat = M['Chrome'] if style == 'dish5' else rimM
    parts.append(prim('torus', name + '_lip', coll, lip_mat, loc=(hub[0], face_y, hub[2]), rot=(math.pi / 2, 0, 0),
                      major_radius=rimR, minor_radius=0.020 if style != 'beadlock' else 0.028, major_segments=72, minor_segments=12))
    if style == 'dish5':  # polished stepped lip face
        parts.append(lathe(name + '_dish', coll, M['Chrome'], (hub[0], face_y - side * dish * 0.5, hub[2]), 1.0, dish,
                           [(-0.5 * side, rimR * 0.93), (0.5 * side, rimR * 0.985)], seg=72))
    parts.append(prim('cylinder', name + '_barrel', coll, M['DarkTrim'], loc=(hub[0], hub[1] + side * TW * 0.12, hub[2]),
                      rot=(math.pi / 2, 0, 0), radius=rimR * 0.985, depth=TW * 0.62, vertices=64, end_fill_type='NOTHING'))
    parts.append(prim('cylinder', name + '_back', coll, M['Grille'], loc=(hub[0], hub[1] - side * TW * 0.15, hub[2]),
                      rot=(math.pi / 2, 0, 0), radius=rimR * 0.98, depth=0.01, vertices=48))
    parts.append(prim('cylinder', name + '_disc', coll, M['Brake'], loc=(hub[0], hub[1] + side * TW * 0.22, hub[2]),
                      rot=(math.pi / 2, 0, 0), radius=rimR * 0.80, depth=0.026, vertices=64))
    parts.append(prim('cylinder', name + '_bell', coll, M['MetalDark'], loc=(hub[0], hub[1] + side * TW * 0.25, hub[2]),
                      rot=(math.pi / 2, 0, 0), radius=rimR * 0.38, depth=0.04, vertices=40))
    cal = box(name + '_caliper', coll, calM, (hub[0] + rimR * 0.50, hub[1] + side * TW * 0.27, hub[2] + rimR * 0.34),
              (0.06, 0.032, 0.115), rot=(0, -0.6, 0), bev=0.015)
    parts.append(cal)
    # spokes
    def spoke(a, w, thick, r0=0.18, r1=0.95, yoff=0.0, tilt=0.0):
        mid = rimR * (r0 + r1) / 2
        half = rimR * (r1 - r0) / 2
        o = box(name + '_spoke', coll, rimM, (hub[0] + math.cos(a) * mid, spoke_y + yoff, hub[2] + math.sin(a) * mid),
                (half, thick, w), rot=(tilt, -a, 0), bev=0.008, seg=2)
        parts.append(o)
    if style == 'dish5':
        for i in range(5):
            a = i / 5 * math.tau + 0.3
            for off in (-0.08, 0.08):
                spoke(a + off, 0.022, 0.018)
    elif style == 'mesh':
        for i in range(12):
            a = i / 12 * math.tau
            spoke(a + 0.13, 0.010, 0.013, 0.25, 0.97, side * 0.006, 0.0)
            spoke(a - 0.13, 0.010, 0.013, 0.25, 0.97, -side * 0.004, 0.0)
        parts.append(prim('torus', name + '_meshring', coll, rimM, loc=(hub[0], spoke_y, hub[2]), rot=(math.pi / 2, 0, 0),
                          major_radius=rimR * 0.60, minor_radius=0.009, major_segments=48, minor_segments=8))
    elif style == 'gt':
        for i in range(10):
            a = i / 10 * math.tau
            spoke(a, 0.016, 0.02, 0.22, 0.97)
        parts.append(prim('cylinder', name + '_centrelock', coll, M['Caliper_' + spec['id']], loc=(hub[0], face_y - side * 0.005, hub[2]),
                          rot=(math.pi / 2, 0, 0), radius=0.05, depth=0.05, vertices=6))
    elif style == 'rally6':
        for i in range(6):
            spoke(i / 6 * math.tau, 0.042, 0.020, 0.20, 0.96)
    elif style == 'beadlock':
        parts.append(prim('cylinder', name + '_face', coll, rimM, loc=(hub[0], spoke_y, hub[2]), rot=(math.pi / 2, 0, 0),
                          radius=rimR * 0.92, depth=0.02, vertices=64))
        for i in range(8):
            a = i / 8 * math.tau + 0.2
            parts.append(prim('cylinder', name + '_hole', coll, M['Grille'],
                              loc=(hub[0] + math.cos(a) * rimR * 0.60, spoke_y + side * 0.006, hub[2] + math.sin(a) * rimR * 0.60),
                              rot=(math.pi / 2, 0, 0), radius=rimR * 0.17, depth=0.012, vertices=24))
        ring = prim('torus', name + '_beadring', coll, M['MetalDark'], loc=(hub[0], face_y + side * 0.012, hub[2]), rot=(math.pi / 2, 0, 0),
                    major_radius=rimR * 1.02, minor_radius=0.018, major_segments=72, minor_segments=8)
        parts.append(ring)
        for i in range(24):
            a = i / 24 * math.tau
            parts.append(prim('cylinder', name + '_bolt', coll, M['Chrome'],
                              loc=(hub[0] + math.cos(a) * rimR * 1.02, face_y + side * 0.03, hub[2] + math.sin(a) * rimR * 1.02),
                              rot=(math.pi / 2, 0, 0), radius=0.009, depth=0.012, vertices=6))
    parts.append(prim('cylinder', name + '_hub', coll, rimM, loc=(hub[0], spoke_y, hub[2]),
                      rot=(math.pi / 2, 0, 0), radius=rimR * 0.24, depth=0.04, vertices=40))
    for i in range(5):  # lug nuts
        a = i / 5 * math.tau
        parts.append(prim('cylinder', name + '_lug', coll, M['Chrome'],
                          loc=(hub[0] + math.cos(a) * rimR * 0.15, spoke_y + side * 0.022, hub[2] + math.sin(a) * rimR * 0.15),
                          rot=(math.pi / 2, 0, 0), radius=0.011, depth=0.016, vertices=6))
    parts.append(prim('cylinder', name + '_cap', coll, M['Carbon'], loc=(hub[0], spoke_y + side * 0.024, hub[2]),
                      rot=(math.pi / 2, 0, 0), radius=rimR * 0.07, depth=0.01, vertices=24))
    bpy.context.view_layer.update()
    inv = empty.matrix_world.inverted()
    for p in parts:
        p.parent = empty
        p.matrix_parent_inverse = inv
    return empty

# ---------------------------------------------------------------- aero helpers
def wing_airfoil(coll, name, x, z, span, chord, thick=0.035, material=None, tilt=-0.16, y0=0.0):
    prof = [(0.5, 0.0), (0.30, 0.55), (0.0, 0.72), (-0.35, 0.45), (-0.5, 0.05),
            (-0.35, -0.30), (0.0, -0.38), (0.30, -0.28)]
    rows = []
    for yy, cf in [(-0.5, 0.84), (-0.42, 0.95), (-0.25, 1.0), (0.0, 1.0), (0.25, 1.0), (0.42, 0.95), (0.5, 0.84)]:
        row = []
        for (px, pz) in prof:
            lx, lz = px * chord * cf, pz * thick * 2.2
            row.append((x + lx * math.cos(tilt) - lz * math.sin(tilt), y0 + yy * span, z + lx * math.sin(tilt) + lz * math.cos(tilt)))
        rows.append(row)
    verts = [v for r in rows for v in r]
    n = len(prof); faces = []
    for i in range(len(rows) - 1):
        for j in range(n):
            j2 = (j + 1) % n
            faces.append((i * n + j, i * n + j2, (i + 1) * n + j2, (i + 1) * n + j))
    for end, flip in ((0, True), (len(rows) - 1, False)):
        b = end * n
        c = [sum(v[k] for v in verts[b:b + n]) / n for k in range(3)]
        ci = len(verts); verts.append(tuple(c))
        for j in range(n):
            j2 = (j + 1) % n
            faces.append((ci, b + j2, b + j) if flip else (ci, b + j, b + j2))
    o = mesh_obj(name, verts, faces, coll, material=material or M['Carbon'])
    subdiv_apply(o, 1)
    return o

# ---------------------------------------------------------------- lights
def front_lights(spec, S, coll):
    style = spec['lights']
    for side in (1, -1):
        if style == 'slim':  # swept narrow projector
            s = 0.955; hx, hz, hy = S.x(s), S.sh(s) - 0.045, side * S.hw(s) * 0.70
            box('headlight_housing', coll, M['DarkTrim'], (hx, hy, hz), (0.20, 0.075, 0.045), rot=(0, 0.20, side * 0.50), bev=0.03)
            box('headlight_lens', coll, M['LensClear'], (hx + 0.01, hy, hz + 0.006), (0.205, 0.08, 0.047), rot=(0, 0.20, side * 0.50), bev=0.035)
            for k, d in enumerate((0.07, -0.05)):
                prim('sphere', 'projector', coll, M['LightFront'], loc=(hx + 0.02 + d * 0.3, hy - side * d * 0.6 + side * 0.01, hz + 0.004),
                     scale=(0.04, 0.04, 0.034), segments=24, ring_count=12)
            box('drl', coll, M['LightFront'], (hx + 0.02, hy + side * 0.035, hz + 0.03), (0.15, 0.008, 0.006), rot=(0, 0.2, side * 0.50), bev=0.004)
            box('indicator', coll, M['LightAmber'], (S.x(0.985), side * S.hw(0.985) * 0.80, S.bot(0.985) + 0.10), (0.02, 0.07, 0.02), bev=0.008)
        elif style == 'rect':
            s = 0.955; hx, hz, hy = S.x(s), S.sh(s) - 0.05, side * S.hw(s) * 0.66
            box('headlight_housing', coll, M['DarkTrim'], (hx, hy, hz), (0.11, 0.19, 0.055), rot=(0, 0.12, side * 0.25), bev=0.02)
            box('headlight_lens', coll, M['LensClear'], (hx + 0.015, hy, hz), (0.11, 0.195, 0.057), rot=(0, 0.12, side * 0.25), bev=0.02)
            for d in (0.08, -0.06):
                prim('cylinder', 'projector', coll, M['LightFront'], loc=(hx + 0.07, hy + side * d, hz + 0.002),
                     rot=(0, math.pi / 2, 0), radius=0.036, depth=0.05, vertices=28)
                prim('torus', 'projector_ring', coll, M['Chrome'], loc=(hx + 0.085, hy + side * d, hz + 0.002), rot=(0, math.pi / 2, 0),
                     major_radius=0.044, minor_radius=0.006, major_segments=28, minor_segments=6)
            box('drl', coll, M['LightFront'], (hx + 0.08, hy, hz - 0.042), (0.012, 0.17, 0.006), rot=(0, 0, side * 0.25))
            box('indicator', coll, M['LightAmber'], (S.x(0.99), side * S.hw(0.99) * 0.84, S.bot(0.99) + 0.11), (0.015, 0.06, 0.018), bev=0.006)
        elif style == 'quadround':
            s = 0.995; hx = S.x(s); hz = S.sh(s) - 0.09
            for k, dy in enumerate((0.60, 0.80)):
                y = side * S.HW * dy
                prim('cylinder', 'headlight_bucket', coll, M['Chrome'], loc=(hx - 0.01, y, hz), rot=(0, math.pi / 2, 0), radius=0.085, depth=0.06, vertices=40)
                prim('sphere', 'headlight_lens', coll, M['LightFront'], loc=(hx + 0.02, y, hz), scale=(0.03, 0.072, 0.072), segments=32, ring_count=16)
                prim('torus', 'headlight_ring', coll, M['Chrome'], loc=(hx + 0.025, y, hz), rot=(0, math.pi / 2, 0),
                     major_radius=0.078, minor_radius=0.009, major_segments=40, minor_segments=8)
            box('indicator', coll, M['LightAmber'], (hx + 0.01, side * S.HW * 0.36, S.bot(s) + 0.16), (0.02, 0.07, 0.025), bev=0.01)
        elif style == 'round':  # fender-top ovals (GT3)
            s = 0.90; hx, hz, hy = S.x(s), S.sh(s) - 0.02, side * S.hw(s) * 0.66
            prim('sphere', 'headlight_housing', coll, M['DarkTrim'], loc=(hx, hy, hz), scale=(0.16, 0.13, 0.11), rot=(0, 0.35, 0), segments=40, ring_count=20)
            prim('sphere', 'headlight_lens', coll, M['LensClear'], loc=(hx + 0.04, hy, hz + 0.012), scale=(0.17, 0.125, 0.105), rot=(0, 0.35, 0), segments=40, ring_count=20)
            for dy, dz in ((0.035, 0.02), (-0.035, 0.02), (0.035, -0.025), (-0.035, -0.025)):
                prim('sphere', 'led', coll, M['LightFront'], loc=(hx + 0.10, hy + dy, hz + 0.02 + dz), scale=(0.03, 0.026, 0.026), segments=16, ring_count=10)
            prim('torus', 'drl_ring', coll, M['LightFront'], loc=(hx + 0.11, hy, hz + 0.02), rot=(0, math.pi / 2 - 0.35, 0),
                 major_radius=0.085, minor_radius=0.008, major_segments=48, minor_segments=8)
            box('front_drl', coll, M['LightFront'], (S.x(0.985), side * S.hw(0.985) * 0.70, S.bot(0.985) + 0.12), (0.012, 0.10, 0.012), bev=0.006)
        elif style == 'roundbox':  # SUV: square bezel with round lamp
            s = 0.995; hx, hz, hy = S.x(s) + 0.005, S.sh(s) - 0.12, side * S.HW * 0.70
            box('headlight_bezel', coll, M['Plastic'], (hx - 0.02, hy, hz), (0.05, 0.13, 0.13), bev=0.025)
            prim('cylinder', 'headlight_bucket', coll, M['Chrome'], loc=(hx + 0.02, hy, hz), rot=(0, math.pi / 2, 0), radius=0.10, depth=0.04, vertices=40)
            prim('sphere', 'headlight_lens', coll, M['LightFront'], loc=(hx + 0.04, hy, hz), scale=(0.03, 0.088, 0.088), segments=32, ring_count=16)
            prim('torus', 'drl_ring', coll, M['LightFront'], loc=(hx + 0.05, hy, hz), rot=(0, math.pi / 2, 0),
                 major_radius=0.094, minor_radius=0.008, major_segments=40, minor_segments=8)
            box('indicator', coll, M['LightAmber'], (hx + 0.02, side * S.HW * 0.90, hz), (0.03, 0.035, 0.06), bev=0.012)

def rear_lights(spec, S, coll):
    style = spec['rear']
    rx = S.x(0.0); dz = spec['deck']
    if style == 'wrap':
        for side in (1, -1):
            s = 0.02
            box('taillight', coll, M['LightRear'], (S.x(s) + 0.01, side * S.hw(s) * 0.74, S.sh(s) - 0.09), (0.045, 0.22, 0.045), rot=(0, 0, side * -0.32), bev=0.02)
            box('taillight_lens', coll, M['LensClear'], (S.x(s) + 0.005, side * S.hw(s) * 0.74, S.sh(s) - 0.09), (0.05, 0.23, 0.05), rot=(0, 0, side * -0.32), bev=0.025)
            for k in range(3):
                prim('torus', 'taillight_ring', coll, M['LightRear'], loc=(rx + 0.0, side * (S.HW * 0.55 + k * 0.11), S.sh(s) - 0.09),
                     rot=(0, math.pi / 2, 0), major_radius=0.032, minor_radius=0.006, major_segments=24, minor_segments=6)
    elif style == 'rectwide':
        for side in (1, -1):
            box('taillight', coll, M['LightRear'], (rx + 0.03, side * S.HW * 0.62, dz - 0.10), (0.03, 0.27, 0.055), rot=(0, 0, side * -0.10), bev=0.018)
            box('reverse', coll, M['Reflector'], (rx + 0.025, side * S.HW * 0.46, dz - 0.10), (0.03, 0.05, 0.05), bev=0.01)
        box('trunk_garnish', coll, M['Chrome'], (rx + 0.03, 0, dz - 0.12), (0.02, S.HW * 0.30, 0.025), bev=0.01)
    elif style == 'bar_segmented':
        box('rear_panel', coll, M['DarkTrim'], (rx + 0.035, 0, dz - 0.14), (0.03, S.HW * 0.86, 0.075), bev=0.02)
        for k in range(-4, 5):
            if k == 0:
                continue
            box('taillight_seg', coll, M['LightRear'], (rx + 0.02, k * S.HW * 0.19, dz - 0.14), (0.02, S.HW * 0.085, 0.055), bev=0.01)
    elif style == 'bar':
        box('rear_bar', coll, M['LightRear'], (rx + 0.03, 0, dz - 0.115), (0.03, S.HW * 0.84, 0.020), bev=0.012)
        for side in (1, -1):
            box('taillight', coll, M['LightRear'], (rx + 0.06, side * S.HW * 0.70, dz - 0.13), (0.06, 0.14, 0.035), rot=(0, 0, side * -0.25), bev=0.02)
        box('rear_panel', coll, M['DarkTrim'], (rx + 0.04, 0, dz - 0.25), (0.04, S.HW * 0.62, 0.08), bev=0.02)
    elif style == 'vert':  # hatch corner lamps
        for side in (1, -1):
            box('taillight', coll, M['LightRear'], (rx + 0.03, side * S.HW * 0.86, dz + 0.10), (0.04, 0.09, 0.17), bev=0.03)
            box('taillight_lens', coll, M['LensClear'], (rx + 0.025, side * S.HW * 0.86, dz + 0.10), (0.045, 0.095, 0.175), bev=0.035)
            box('reverse', coll, M['Reflector'], (rx + 0.005, side * S.HW * 0.86, dz - 0.03), (0.02, 0.07, 0.03), bev=0.01)
    elif style == 'square':  # SUV small lamps on corners
        for side in (1, -1):
            box('taillight_bezel', coll, M['Plastic'], (rx + 0.0, side * S.HW * 0.88, dz - 0.18), (0.03, 0.08, 0.15), bev=0.02)
            box('taillight', coll, M['LightRear'], (rx - 0.015, side * S.HW * 0.88, dz - 0.14), (0.02, 0.065, 0.08), bev=0.012)
            box('indicator', coll, M['LightAmber'], (rx - 0.015, side * S.HW * 0.88, dz - 0.27), (0.02, 0.065, 0.035), bev=0.01)
    # third brake light
    if spec['id'] in ('rally', 'suv', 'sedan'):
        cab_s0 = spec['cabin'][0][0]
        zt = spec['roof'] - 0.04 if spec['id'] != 'sedan' else spec['deck'] + 0.02
        xt = S.x(cab_s0) + (0.02 if spec['id'] != 'sedan' else -0.05)
        box('brake3', coll, M['LightRear'], (xt, 0, zt), (0.012, 0.18, 0.012), bev=0.005)

# ---------------------------------------------------------------- common details
def exhaust_tip(coll, x, y, z, r=0.045, length=0.16):
    prim('cylinder', 'exhaust', coll, M['Exhaust'], loc=(x, y, z), rot=(0, math.pi / 2, 0), radius=r, depth=length, vertices=32)
    prim('cylinder', 'exhaust_hole', coll, M['Grille'], loc=(x - length / 2 + 0.003, y, z), rot=(0, math.pi / 2, 0), radius=r * 0.8, depth=0.012, vertices=32)

def common_details(spec, S, coll, paint, accent):
    L, HW = spec['L'], S.HW
    fx, rx = S.x(1.0), S.x(0.0)
    belt = spec['belt']
    s_ws = spec['cabin'][-1][0]
    # grille / intake
    nb, nt = S.bot(0.995), S.sh(0.995)
    if spec['id'] == 'suv':
        box('grille', coll, M['Plastic'], (fx - 0.01, 0, nt - 0.12), (0.035, HW * 0.48, 0.14), bev=0.02)
        for k in range(7):
            box('grille_bar', coll, M['DarkTrim'], (fx + 0.01, (k - 3) * HW * 0.13, nt - 0.12), (0.01, 0.018, 0.12), bev=0.005)
        box('bumper_front', coll, M['Plastic'], (fx + 0.04, 0, nb + 0.10), (0.08, HW * 0.98, 0.10), bev=0.03)
    elif spec['id'] == 'muscle':
        box('grille', coll, M['Grille'], (fx - 0.01, 0, nt - 0.09), (0.03, HW * 0.86, 0.085), bev=0.02)
        for k in range(5):
            box('grille_slat', coll, M['MetalDark'], (fx + 0.012, 0, nt - 0.15 + k * 0.03), (0.006, HW * 0.84, 0.004))
    else:
        mouth_z = (nb + nt) / 2 - 0.03
        box('intake', coll, M['Grille'], (fx - 0.04, 0, mouth_z), (0.06, HW * 0.52, 0.075), rot=(0, 0.15, 0), bev=0.035)
        for k in range(4):
            box('intake_slat', coll, M['Carbon'], (fx - 0.005, 0, mouth_z - 0.05 + k * 0.034), (0.012, HW * 0.50, 0.005), rot=(0, 0.15, 0))
        for side in (1, -1):
            box('side_intake_front', coll, M['Grille'], (fx - 0.10, side * HW * 0.70, nb + 0.10), (0.06, HW * 0.15, 0.05), rot=(0, 0.2, side * -0.25), bev=0.025)
    # plates (blank)
    box('plate_front', coll, M['Plate'], (fx + (0.03 if spec['id'] in ('suv',) else 0.0), 0, nb + 0.08 if spec['id'] != 'suv' else nb + 0.10), (0.006, 0.20, 0.05), bev=0.004)
    box('plate_rear', coll, M['Plate'], (rx - 0.005, 0, spec['deck'] - 0.30 if spec['id'] not in ('rally', 'suv') else spec['deck'] - 0.24), (0.006, 0.20, 0.05), bev=0.004)
    # rear bumper / diffuser
    rb = S.bot(0.01)
    if spec['id'] == 'suv':
        box('bumper_rear', coll, M['Plastic'], (rx - 0.03, 0, rb + 0.06), (0.07, HW * 0.98, 0.09), bev=0.03)
    elif spec['id'] != 'muscle':
        box('diffuser', coll, M['Carbon'], (rx + 0.16, 0, rb + 0.04), (0.20, HW * 0.70, 0.06), rot=(0, -0.22, 0), bev=0.03)
        nfin = 7 if spec['id'] == 'gt3' else 4
        for i in range(nfin):
            box('diffuser_fin', coll, M['Carbon'], (rx + 0.10, (i - (nfin - 1) / 2) * HW * 1.3 / nfin, rb + 0.02),
                (0.20, 0.008, 0.07), rot=(0, -0.22, 0))
    # exhaust
    ex = spec['exhaust']; ez = S.bot(0.01) + 0.07
    if ex == 'single_big':
        exhaust_tip(coll, rx + 0.03, -HW * 0.55, ez, 0.055, 0.22)
    elif ex == 'quad':
        for side in (1, -1):
            for dy in (0.50, 0.66):
                exhaust_tip(coll, rx + 0.03, side * HW * dy, ez, 0.04)
    elif ex == 'center2':
        for side in (1, -1):
            exhaust_tip(coll, rx + 0.03, side * 0.10, ez + 0.10, 0.05)
    elif ex == 'dual_side':
        for side in (1, -1):
            exhaust_tip(coll, rx + 0.06, side * HW * 0.62, ez - 0.02, 0.05, 0.22)
    elif ex == 'side_low':
        exhaust_tip(coll, rx + 0.35, -HW * 0.90, S.bot(0.1) + 0.04, 0.045, 0.20)
    # mirrors
    mx = S.x(s_ws) - 0.08
    for side in (1, -1):
        cw = spec['cabinW'] * 0.95
        tube('mirror_stalk', coll, M['DarkTrim'], [(mx, side * cw, belt + 0.02), (mx + 0.02, side * (cw + 0.07), belt + 0.08)], 0.016)
        prim('sphere', 'mirror', coll, paint, loc=(mx + 0.02, side * (cw + 0.10), belt + 0.10),
             scale=(0.055, 0.11 if spec['id'] == 'suv' else 0.095, 0.058 if spec['id'] != 'suv' else 0.09), segments=32, ring_count=16)
        prim('sphere', 'mirror_glass', coll, M['Chrome'], loc=(mx - 0.012, side * (cw + 0.10), belt + 0.10),
             scale=(0.045, 0.10 if spec['id'] == 'suv' else 0.085, 0.05 if spec['id'] != 'suv' else 0.08), segments=24, ring_count=12)
    # door lines + handles + crease
    door_front = S.x(s_ws) - 0.05
    doors = [(door_front, door_front - (1.05 if spec['seats'] == 4 else 1.20))]
    if 'four_doors' in spec['kit'] or spec['id'] == 'suv':
        doors = [(door_front, door_front - 0.98), (door_front - 0.98, door_front - 1.85)]
    for side in (1, -1):
        for (d0, d1) in doors:
            for xx in (d0, d1):
                sx = xx / L + 0.5
                zb = S.bot(sx) + 0.10
                tube('door_line', coll, M['DarkTrim'],
                     [(xx, side * S.hw(sx) * 1.003, belt - 0.02), (xx - 0.01, side * S.hw(sx) * 1.006, (belt + zb) / 2), (xx, side * S.hw(sx) * 0.99, zb)], 0.006)
            hx = d1 + 0.18
            box('door_handle', coll, M['Chrome'] if spec['id'] in ('muscle', 'sedan') else M['DarkTrim'],
                (hx, side * S.hw(hx / L + 0.5) * 1.004, belt - 0.07), (0.075, 0.012, 0.014), bev=0.006)
        tube('crease', coll, paint, [(S.x(0.85), side * S.hw(0.85) * 0.985, S.sh(0.85) - 0.10), (S.x(0.6), side * S.hw(0.6) * 1.0, belt - 0.13),
                                     (S.x(0.35), side * S.hw(0.35) * 1.0, belt - 0.11), (S.x(0.12), side * S.hw(0.12) * 0.995, S.sh(0.12) - 0.08)],
             0.008, smooth_curve=True)
        # side indicator / marker
        box('side_marker', coll, M['LightAmber'], (S.x(0.86), side * S.hw(0.86) * 1.0, S.sh(0.86) - 0.09), (0.03, 0.006, 0.012), bev=0.004)
    # windshield wiper(s)
    zc = S.top(s_ws) + 0.01
    for dy in (0.25, -0.20):
        tube('wiper', coll, M['DarkTrim'], [(S.x(s_ws) - 0.02, dy - 0.25, zc + 0.01), (S.x(s_ws) - 0.06, dy + 0.22, zc + 0.02)], 0.007)
    # cowl
    box('cowl', coll, M['Plastic'], (S.x(s_ws) - 0.005, 0, zc - 0.012), (0.04, spec['cabinW'] * 0.85, 0.006), bev=0.004)

# ---------------------------------------------------------------- per-car kit
def flare(coll, material, hub, R, side, y, bulge=0.05, thick=0.035):
    pts = []
    for k in range(17):
        a = math.radians(8 + k * (164 / 16))
        pts.append((hub[0] + math.cos(a) * (R + 0.07), y + side * bulge * math.sin(a) * 0.6, hub[2] + math.sin(a) * (R + 0.07)))
    return tube('flare', coll, material, pts, thick, bevel_res=4, smooth_curve=True)

def kit(spec, S, coll, paint, accent, hubs):
    k = spec['kit']; HW = S.HW
    fx, rx = S.x(1.0), S.x(0.0)
    dz = spec['deck']; R = spec['tireR']
    if 'overfenders' in k or 'plastic_flares' in k:
        m = paint if 'overfenders' in k else M['Plastic']
        for (hx, hy, hz) in hubs:
            side = 1 if hy > 0 else -1
            o = flare(coll, m, (hx, 0, hz), R, side, side * (S.hw(hx / spec['L'] + 0.5) - 0.01),
                      bulge=0.06 if 'overfenders' in k else 0.05, thick=0.04 if spec['id'] != 'suv' else 0.055)
            yc = side * S.hw(hx / spec['L'] + 0.5)
            for v in o.data.vertices:
                v.co.y = yc + (v.co.y - yc) * 1.6
    if 'lip' in k:
        box('front_lip', coll, M['Carbon'], (fx - 0.14, 0, S.bot(0.98) - 0.005), (0.12, HW * 0.80, 0.012), bev=0.01)
    if 'splitter' in k:
        box('splitter', coll, M['Carbon'], (fx - 0.12, 0, S.bot(0.98) - 0.03), (0.20, HW * 0.92, 0.012), bev=0.01)
        for side in (1, -1):
            box('splitter_strut', coll, M['MetalDark'], (fx - 0.05, side * 0.35, S.bot(0.98) + 0.02), (0.008, 0.008, 0.05))
    if 'canards' in k or 'canards_small' in k:
        n = 2 if 'canards' in k else 1
        for side in (1, -1):
            for j in range(n):
                box('canard', coll, M['Carbon'], (fx - 0.10 - j * 0.03, side * S.hw(0.97) * 0.93, S.bot(0.97) + 0.13 + j * 0.08),
                    (0.09, 0.07, 0.005), rot=(side * 0.12, -0.18, side * 0.4), bev=0.003)
    if 'skirts' in k:
        for side in (1, -1):
            box('skirt', coll, M['Carbon'] if spec['id'] != 'rally' else M['Plastic'],
                (spec['axle'], side * (S.hw(0.5) * 0.985), S.bot(0.5) + 0.025), (spec['wb'] * 0.36, 0.03, 0.04), bev=0.02)
    if 'ducktail_wing' in k:
        wing_airfoil(coll, 'wing', rx + 0.18, dz + 0.20, HW * 1.65, 0.26, 0.022, M['Carbon'], tilt=-0.12)
        for side in (1, -1):
            box('wing_stand', coll, M['Carbon'], (rx + 0.22, side * HW * 0.62, dz + 0.10), (0.06, 0.008, 0.10), rot=(0, -0.25, 0), bev=0.006)
            box('endplate', coll, M['Carbon'], (rx + 0.18, side * HW * 0.83, dz + 0.21), (0.15, 0.006, 0.055), bev=0.008)
    if 'ducktail' in k:
        box('ducktail', coll, paint, (rx + 0.13, 0, dz + 0.03), (0.15, HW * 0.84, 0.03), rot=(0, -0.28, 0), bev=0.025)
    if 'trunk_lip' in k:
        box('trunk_lip', coll, M['Carbon'], (rx + 0.13, 0, S.top(0.03) + 0.02), (0.10, HW * 0.80, 0.014), rot=(0, -0.20, 0), bev=0.012)
    if 'swan_wing' in k:
        wing_airfoil(coll, 'wing', rx + 0.24, dz + 0.42, HW * 1.80, 0.40, 0.028, M['Carbon'])
        wing_airfoil(coll, 'gurney', rx + 0.06, dz + 0.455, HW * 1.80, 0.05, 0.012, accent, tilt=-1.2)
        for side in (1, -1):
            tube('wing_mount', coll, M['Carbon'], [(rx + 0.60, side * 0.30, dz - 0.02), (rx + 0.48, side * 0.30, dz + 0.30),
                                                    (rx + 0.30, side * 0.30, dz + 0.47)], 0.03, smooth_curve=True)
            box('endplate', coll, M['Carbon'], (rx + 0.24, side * HW * 0.91, dz + 0.42), (0.20, 0.008, 0.10), rot=(0, -0.16, 0), bev=0.02)
    if 'hood_vents' in k:
        for side in (1, -1):
            for j in range(5):
                s = 0.83 - j * 0.018
                box('hood_louver', coll, M['Carbon'], (S.x(s), side * 0.24, S.top(s) + 0.012), (0.018, 0.17, 0.006), rot=(0, 0.35, 0), bev=0.003)
    if 'fender_louvers' in k:
        fh = hubs[0]
        for side in (1, -1):
            for j in range(5):
                s = (fh[0] + 0.05 - j * 0.07) / spec['L'] + 0.5
                box('fender_louver', coll, M['Carbon'], (S.x(s), side * S.hw(s) * 0.78, S.sh(s) + 0.012), (0.02, 0.11, 0.006), rot=(0, 0.4, 0), bev=0.003)
    if 'roof_scoop' in k:
        o = box('roof_scoop', coll, accent, (S.x(0.47), 0, spec['roof'] + 0.03), (0.16, 0.11, 0.035), rot=(0, 0.06, 0), bev=0.03)
        box('roof_scoop_mouth', coll, M['Grille'], (S.x(0.47) + 0.15, 0, spec['roof'] + 0.035), (0.012, 0.085, 0.02), bev=0.008)
    if 'hood_scoop' in k:
        s = 0.80
        box('hood_scoop', coll, paint, (S.x(s), 0, S.top(s) + 0.05), (0.32, 0.24, 0.05), rot=(0, 0.02, 0), bev=0.045, seg=4)
        box('hood_scoop_mouth', coll, M['Grille'], (S.x(s) + 0.30, 0, S.top(s) + 0.07), (0.02, 0.19, 0.03), bev=0.012)
        for j in range(3):
            box('scoop_fin', coll, M['Chrome'], (S.x(s) + 0.31, (j - 1) * 0.09, S.top(s) + 0.07), (0.012, 0.004, 0.028))
    if 'chrome_bumpers' in k:
        for (xx, zz, nm) in ((fx + 0.04, S.bot(0.99) + 0.12, 'bumper_front'), (rx - 0.03, S.bot(0.01) + 0.14, 'bumper_rear')):
            b = box(nm, coll, M['Chrome'], (xx, 0, zz), (0.05, HW * 0.97, 0.05), bev=0.035, seg=4)
            for side in (1, -1):
                box(nm + '_wrap', coll, M['Chrome'], (xx - math.copysign(0.10, xx), side * HW * 0.96, zz), (0.12, 0.05, 0.05), rot=(0, 0, side * math.copysign(0.25, xx)), bev=0.035, seg=4)
    if 'stripes' in k:
        for yy in (0.17, -0.17):
            pts = []
            for i in range(30):
                s = 0.995 - i * (0.995 - 0.005) / 29
                if spec['cabin'][0][0] < s < spec['cabin'][-1][0]:
                    continue
                pts.append(s)
            for seg_ in (lambda s: s > 0.5, lambda s: s < 0.5):
                ss = [s for s in pts if seg_(s)]
                if len(ss) < 2:
                    continue
                verts, faces = [], []
                for i, s in enumerate(ss):
                    z = S.top(s) + 0.006
                    verts += [(S.x(s), yy - 0.075, z), (S.x(s), yy + 0.075, z)]
                    if i:
                        faces.append((2 * i - 2, 2 * i - 1, 2 * i + 1, 2 * i))
                o = mesh_obj('stripe', verts, faces, coll, material=M['Stripe'])
                sol = o.modifiers.new('sol', 'SOLIDIFY'); sol.thickness = 0.004
            # roof stripe
            verts, faces = [], []
            ck = sample_keys(spec['cabin'], 30)
            for i, (s, wf, rz) in enumerate(ck):
                verts += [(S.x(s), yy - 0.075, rz + 0.006), (S.x(s), yy + 0.075, rz + 0.006)]
                if i:
                    faces.append((2 * i - 2, 2 * i - 1, 2 * i + 1, 2 * i))
            o = mesh_obj('stripe_roof', verts, faces, coll, material=M['Stripe'])
            sol = o.modifiers.new('sol', 'SOLIDIFY'); sol.thickness = 0.004
    if 'light_pod' in k:
        z = S.top(0.93) + 0.0
        box('pod_bar', coll, M['Plastic'], (S.x(0.975), 0, z - 0.02), (0.03, HW * 0.70, 0.03), bev=0.012)
        for j in range(4):
            y = (j - 1.5) * HW * 0.42
            prim('cylinder', 'pod_light', coll, M['Plastic'], loc=(S.x(0.975) + 0.04, y, z + 0.08), rot=(0, math.pi / 2, 0), radius=0.085, depth=0.08, vertices=40)
            prim('sphere', 'pod_lens', coll, M['LightFront'], loc=(S.x(0.975) + 0.08, y, z + 0.08), scale=(0.025, 0.075, 0.075), segments=32, ring_count=16)
            prim('torus', 'pod_ring', coll, M['Chrome'], loc=(S.x(0.975) + 0.085, y, z + 0.08), rot=(0, math.pi / 2, 0),
                 major_radius=0.08, minor_radius=0.008, major_segments=40, minor_segments=8)
    if 'mudflaps' in k:
        for (hx, hy, hz) in hubs:
            side = 1 if hy > 0 else -1
            box('mudflap', coll, M['Rubber'] if spec['id'] == 'suv' else accent, (hx - R - 0.10, hy, max(0.06, hz - R * 0.35)),
                (0.006, spec['tireWr'] * 0.55, R * 0.55), bev=0.004)
    if 'roof_vent' in k:
        box('roof_vent', coll, M['Plastic'], (S.x(0.40), 0, spec['roof'] + 0.025), (0.14, 0.12, 0.025), bev=0.02)
        box('roof_vent_mouth', coll, M['Grille'], (S.x(0.40) + 0.13, 0, spec['roof'] + 0.03), (0.01, 0.10, 0.015), bev=0.006)
    if 'roof_spoiler' in k:
        box('roof_spoiler', coll, paint, (S.x(0.035), 0, spec['roof'] - 0.02), (0.13, spec['cabinW'] * 0.98, 0.022), rot=(0, -0.18, 0), bev=0.02)
        for side in (1, -1):
            box('roof_spoiler_plate', coll, paint, (S.x(0.035), side * spec['cabinW'] * 0.98, spec['roof'] - 0.05), (0.12, 0.008, 0.05), bev=0.008)
    if 'roof_rack' in k:
        rz = spec['roof'] + 0.10; x0, x1 = S.x(0.07), S.x(0.56); cw = spec['cabinW'] * 0.92
        for side in (1, -1):
            tube('rack_rail', coll, M['MetalDark'], [(x0, side * cw, rz), (x1, side * cw, rz)], 0.022)
            for xx in (x0 + 0.05, (x0 + x1) / 2, x1 - 0.05):
                box('rack_foot', coll, M['Plastic'], (xx, side * cw, spec['roof'] + 0.04), (0.04, 0.03, 0.05), bev=0.01)
        for j in range(6):
            xx = x0 + (x1 - x0) * j / 5
            tube('rack_bar', coll, M['MetalDark'], [(xx, -cw, rz + 0.01), (xx, cw, rz + 0.01)], 0.016)
        tube('rack_front', coll, M['MetalDark'], [(x1, -cw, rz), (x1 + 0.06, -cw, rz + 0.07), (x1 + 0.06, cw, rz + 0.07), (x1, cw, rz)], 0.02)
        box('light_bar', coll, M['Plastic'], (x1 + 0.08, 0, rz + 0.10), (0.04, cw * 0.82, 0.04), bev=0.012)
        for j in range(6):
            prim('sphere', 'light_bar_lens', coll, M['LightFront'], loc=(x1 + 0.12, (j - 2.5) * cw * 0.27, rz + 0.10),
                 scale=(0.012, 0.055, 0.032), segments=24, ring_count=10)
        # cargo: jerry can + bag
        box('jerry_can', coll, M['MetalDark'], (x0 + 0.40, 0.35, rz + 0.13), (0.17, 0.08, 0.11), bev=0.015)
        box('cargo_bag', coll, M['Plastic'], (x0 + 0.85, -0.10, rz + 0.11), (0.30, 0.40, 0.09), bev=0.06, seg=4)
    if 'spare_tire' in k:
        sx, sz = rx - 0.16, spec['deck'] + 0.02
        st = lathe('spare_tire', coll, M['Tire'], (sx, 0, sz), R * 0.92, spec['tireWr'] * 0.95, TIRE_AT, seg=72, axis='x')
        prim('cylinder', 'spare_rim', coll, M['Rim_' + spec['id']], loc=(sx - 0.03, 0, sz), rot=(0, math.pi / 2, 0), radius=R * 0.92 * 0.58, depth=0.10, vertices=48)
        box('spare_cover', coll, M['Plastic'], (sx - 0.11, 0, sz), (0.012, 0.11, 0.11), bev=0.01)
        box('spare_mount', coll, M['MetalDark'], (rx - 0.03, 0, sz), (0.07, 0.10, 0.05), bev=0.01)
        for i in range(6):
            a = i / 6 * math.tau
            prim('cylinder', 'spare_lug', coll, M['Chrome'], loc=(sx - 0.085, math.cos(a) * 0.08, sz + math.sin(a) * 0.08),
                 rot=(0, math.pi / 2, 0), radius=0.012, depth=0.02, vertices=6)
    if 'bull_bar' in k:
        z0 = S.bot(0.99) + 0.05; x = fx + 0.14
        for side in (1, -1):
            tube('bullbar_upright', coll, M['MetalDark'], [(fx + 0.02, side * 0.40, z0 + 0.10), (x, side * 0.40, z0 + 0.12), (x, side * 0.36, z0 + 0.55),
                                                            (x - 0.04, side * 0.30, z0 + 0.62)], 0.032, smooth_curve=True)
        tube('bullbar_top', coll, M['MetalDark'], [(x - 0.04, -0.30, z0 + 0.62), (x - 0.04, 0.30, z0 + 0.62)], 0.032)
        tube('bullbar_mid', coll, M['MetalDark'], [(x, -0.38, z0 + 0.33), (x, 0.38, z0 + 0.33)], 0.025)
        for side in (1, -1):
            prim('cylinder', 'fog', coll, M['LightFront'], loc=(x + 0.02, side * 0.62, z0 + 0.15), rot=(0, math.pi / 2, 0), radius=0.06, depth=0.07, vertices=32)
            prim('torus', 'fog_ring', coll, M['Chrome'], loc=(x + 0.055, side * 0.62, z0 + 0.15), rot=(0, math.pi / 2, 0),
                 major_radius=0.06, minor_radius=0.008, major_segments=32, minor_segments=8)
        box('winch', coll, M['MetalDark'], (fx + 0.08, 0, z0 + 0.10), (0.08, 0.22, 0.07), bev=0.02)
        for side in (1, -1):
            box('tow_hook', coll, M['Caliper_' + spec['id']], (fx + 0.10, side * 0.55, z0 + 0.02), (0.05, 0.015, 0.03), bev=0.008)
    if 'snorkel' in k:
        s_ws = spec['cabin'][-1][0]
        y = S.hw(0.75) * 0.99
        tube('snorkel', coll, M['Plastic'], [(S.x(0.80), y, S.sh(0.80) - 0.30), (S.x(0.76), y + 0.04, S.sh(0.76) - 0.05),
                                              (S.x(s_ws) - 0.02, y + 0.02, spec['belt'] + 0.10), (S.x(s_ws) - 0.10, y - 0.04, spec['roof'] - 0.12),
                                              (S.x(s_ws) - 0.14, y - 0.08, spec['roof'] + 0.02)], 0.045, smooth_curve=True)
        box('snorkel_head', coll, M['Plastic'], (S.x(s_ws) - 0.10, y - 0.08, spec['roof'] + 0.05), (0.09, 0.06, 0.06), rot=(0, -0.2, 0), bev=0.03)
    if 'side_steps' in k:
        for side in (1, -1):
            box('side_step', coll, M['MetalDark'], (spec['axle'], side * (S.HW + 0.02), S.bot(0.5) - 0.06), (spec['wb'] * 0.33, 0.07, 0.018), bev=0.012)
            for xx in (-0.5, 0.5):
                box('step_bracket', coll, M['MetalDark'], (spec['axle'] + xx, side * (S.HW - 0.06), S.bot(0.5) - 0.02), (0.02, 0.09, 0.04))
    if 'skid_plate' in k:
        box('skid_plate', coll, M['MetalDark'], (fx - 0.30, 0, S.bot(0.9) - 0.04), (0.36, HW * 0.55, 0.012), rot=(0, -0.18, 0), bev=0.01)

# ---------------------------------------------------------------- interior
def add_interior(spec, S, coll, paint, accent):
    L, belt, cw = spec['L'], spec['belt'], spec['cabinW']
    RZ = make_roofz(spec)
    rzx = lambda x: RZ(x / L + 0.5)
    s_ws = spec['cabin'][-1][0]; s_rear = spec['cabin'][0][0]
    xw = S.x(s_ws); xr = S.x(s_rear)
    floor = S.bot(0.5) + 0.16
    dsgn = -1 if spec['rhd'] else 1
    dy = dsgn * cw * 0.50
    seat_m = M['Seat']
    seat_acc = mat('SeatAccent_' + spec['id'], spec['accent'] if spec['id'] != 'gt3' else (0.80, 0.06, 0.04), 0.7, 0.0)
    # tub + rear bulkhead + door cards
    box('cockpit_floor', coll, M['Interior'], ((xw + xr) / 2, 0, floor), ((xw - xr) / 2, cw * 0.95, 0.03))
    box('tunnel', coll, M['Interior'], (xw - 0.70, 0, floor + 0.10), (0.65, 0.12, 0.10), bev=0.04)
    for side in (1, -1):
        box('door_card', coll, M['Interior'], (xw - 0.85, side * cw * 0.97, belt - 0.15), (0.55, 0.025, 0.17), bev=0.02)
        box('door_card_trim', coll, seat_acc, (xw - 0.85, side * cw * 0.95, belt - 0.10), (0.45, 0.008, 0.03), bev=0.006)
        box('door_pull', coll, M['DarkTrim'], (xw - 0.80, side * cw * 0.93, belt - 0.20), (0.12, 0.02, 0.015), bev=0.006)
    # dashboard
    dz = belt - 0.10
    box('dashboard', coll, M['Interior'], (xw - 0.22, 0, dz), (0.24, cw * 0.97, 0.12), rot=(0, 0.22, 0), bev=0.06, seg=4)
    box('dash_top', coll, M['DarkTrim'], (xw - 0.12, 0, dz + 0.11), (0.14, cw * 0.95, 0.02), rot=(0, 0.12, 0), bev=0.015)
    box('binnacle', coll, M['Interior'], (xw - 0.42, dy, dz + 0.10), (0.08, 0.20, 0.07), rot=(0, 0.25, 0), bev=0.04)
    if spec['gauges'] == 'analog':
        for j, gy in enumerate((-0.08, 0.08)):
            prim('cylinder', 'gauge', coll, M['Gauge'], loc=(xw - 0.49, dy + gy, dz + 0.10), rot=(0, math.pi / 2 - 0.3, 0), radius=0.055, depth=0.01, vertices=32)
            prim('torus', 'gauge_ring', coll, M['Chrome'], loc=(xw - 0.495, dy + gy, dz + 0.10), rot=(0, math.pi / 2 - 0.3, 0),
                 major_radius=0.058, minor_radius=0.006, major_segments=32, minor_segments=6)
        for j in range(3):
            prim('cylinder', 'aux_gauge', coll, M['Gauge'], loc=(xw - 0.40, -dy * 0.1 + (j - 1) * 0.075, dz + 0.02), rot=(0, math.pi / 2 - 0.4, 0),
                 radius=0.028, depth=0.01, vertices=24)
    else:
        box('cluster', coll, M['Screen'], (xw - 0.49, dy, dz + 0.10), (0.008, 0.16, 0.055), rot=(0, 0.3, 0))
        box('dash_screen', coll, M['Screen'], (xw - 0.36, 0.0, dz + 0.05), (0.008, 0.14, 0.085), rot=(0, 0.35, 0))
    for vy in (-cw * 0.75, -0.10, 0.10, cw * 0.75):
        box('vent', coll, M['DarkTrim'], (xw - 0.44, vy, dz + 0.02), (0.012, 0.06, 0.026), bev=0.008)
    # console
    box('console', coll, M['Carbon'] if spec['cage'] else M['Interior'], (xw - 0.85, 0, floor + 0.22), (0.45, 0.10, 0.10), rot=(0, 0.06, 0), bev=0.04)
    sx = xw - 0.80
    prim('cylinder', 'shifter', coll, M['Chrome'], loc=(sx, 0, floor + 0.38), rot=(0, 0.25, 0), radius=0.012, depth=0.16, vertices=16)
    prim('sphere', 'shift_knob', coll, M['Carbon'], loc=(sx - 0.02, 0, floor + 0.47), scale=(0.032, 0.032, 0.032), segments=24, ring_count=12)
    prim('cone', 'shift_boot', coll, M['Interior'], loc=(sx + 0.01, 0, floor + 0.32), radius1=0.06, radius2=0.015, depth=0.05, vertices=24)
    if spec['handbrake']:
        tube('hydro_handbrake', coll, M['MetalDark'], [(sx - 0.18, -dsgn * 0.12, floor + 0.32), (sx - 0.06, -dsgn * 0.12, floor + 0.62)], 0.014)
        prim('sphere', 'hb_grip', coll, accent if spec['id'] != 'coupe' else seat_acc, loc=(sx - 0.05, -dsgn * 0.12, floor + 0.65),
             scale=(0.025, 0.025, 0.06), segments=20, ring_count=10)
    # steering wheel
    wx, wz = xw - 0.62, dz + 0.04
    tilt = 0.38
    tube('steer_column', coll, M['Interior'], [(xw - 0.36, dy, dz - 0.02), (wx + 0.05, dy, wz)], 0.03)
    prim('torus', 'steering_wheel', coll, M['Interior'], loc=(wx, dy, wz), rot=(0, math.pi / 2 - tilt, 0),
         major_radius=0.18, minor_radius=0.021, major_segments=64, minor_segments=14)
    prim('cylinder', 'steer_hub', coll, M['Carbon'], loc=(wx, dy, wz), rot=(0, math.pi / 2 - tilt, 0), radius=0.06, depth=0.05, vertices=32)
    c = Vector((wx, dy, wz)); Y = Vector((0, 1, 0)); U = Vector((math.sin(tilt), 0, -math.cos(tilt)))
    for a in (0.0, math.pi, math.pi / 2):
        d = Y * math.cos(a) + U * math.sin(a)
        tube('steer_spoke', coll, M['Carbon'], [tuple(c + d * 0.04), tuple(c + d * 0.17)], 0.014)
    box('steer_marker', coll, seat_acc, tuple(c - U * 0.18), (0.012, 0.012, 0.022))
    for j, py in enumerate((-0.10, 0.0, 0.10)):
        box('pedal', coll, M['MetalDark'], (xw - 0.30, dy + py, floor + 0.12), (0.012, 0.035, 0.05), rot=(0, 0.4, 0), bev=0.006)
    # seats
    def bucket(x, y, z, hi=True):
        b = box('seat_base', coll, seat_m, (x + 0.12, y, z), (0.25, 0.24, 0.06), rot=(0, -0.10, 0), bev=0.04)
        bk = box('seat_back', coll, seat_m, (x - 0.15, y, z + 0.32), (0.07, 0.24, 0.34), rot=(0, 0.22, 0), bev=0.05)
        for bs in (1, -1):
            prim('sphere', 'seat_bolster', coll, seat_m, loc=(x - 0.10, y + bs * 0.23, z + 0.30), scale=(0.10, 0.06, 0.30), rot=(0, 0.22, 0), segments=24, ring_count=14)
            prim('sphere', 'seat_bolster_low', coll, seat_m, loc=(x + 0.12, y + bs * 0.22, z + 0.05), scale=(0.24, 0.06, 0.08), segments=24, ring_count=14)
        box('seat_insert', coll, seat_acc, (x - 0.085, y, z + 0.34), (0.012, 0.11, 0.26), rot=(0, 0.22, 0))
        if hi:
            box('harness_slot', coll, M['Grille'], (x - 0.21, y + 0.07, z + 0.58), (0.03, 0.025, 0.05))
            box('harness_slot', coll, M['Grille'], (x - 0.21, y - 0.07, z + 0.58), (0.03, 0.025, 0.05))
            for hy in (0.07, -0.07):
                box('harness', coll, accent if spec['id'] != 'gt3' else seat_acc, (x - 0.06, y + hy, z + 0.40), (0.006, 0.025, 0.25), rot=(0, 0.22, 0))
        else:
            box('headrest', coll, seat_m, (x - 0.26, y, z + 0.74), (0.06, 0.13, 0.09), rot=(0, 0.22, 0), bev=0.04)
    seat_x = xw - 1.28
    seat_z = floor + 0.13
    for side in (1, -1):
        bucket(seat_x, side * cw * 0.50, seat_z, hi=spec['cage'])
    eye = (seat_x - 0.02, dy, min(seat_z + 0.80, rzx(seat_x) - 0.14))
    if spec['seats'] == 4 and seat_x - 0.85 > xr - 0.4:
        rx = seat_x - 0.85
        head = rzx(rx - 0.20) - 0.10          # clearance under the (sloping) rear roof / backlight
        back_h = max(0.18, min(0.30, (head - seat_z - 0.04) / 2))
        box('rear_bench', coll, seat_m, (rx + 0.10, 0, seat_z + 0.02), (0.24, cw * 0.86, 0.07), bev=0.05)
        box('rear_back', coll, seat_m, (rx - 0.17, 0, seat_z + 0.02 + back_h), (0.07, cw * 0.86, back_h), rot=(0, 0.25, 0), bev=0.05)
        if seat_z + 0.02 + 2 * back_h + 0.17 < head:
            for side in (1, -1):
                box('rear_headrest', coll, seat_m, (rx - 0.24, side * cw * 0.48, seat_z + 2 * back_h + 0.10), (0.05, 0.12, 0.07), rot=(0, 0.25, 0), bev=0.03)
    # roll cage
    if spec['cage']:
        cw2 = cw * 0.80
        hoop_x = seat_x - 0.32
        rt = rzx(hoop_x) - 0.06
        rtf = rzx(xw - 0.55) - 0.09
        for side in (1, -1):
            tube('cage_main', coll, M['MetalDark'], [(hoop_x, side * cw2, floor + 0.05), (hoop_x, side * cw2 * 0.96, rt - 0.03),
                                                     (xw - 0.55, side * cw2 * 0.9, rtf), (xw - 0.22, side * cw2 * 0.95, belt - 0.05)], 0.02)
            tube('cage_door', coll, M['MetalDark'], [(hoop_x, side * cw2, floor + 0.30), (xw - 0.30, side * cw2, belt - 0.10)], 0.018)
            tube('cage_rearstay', coll, M['MetalDark'], [(hoop_x, side * cw2 * 0.96, rt - 0.03), (hoop_x - 0.55, side * cw2 * 0.8, floor + 0.25)], 0.018)
        tube('cage_hoop_top', coll, M['MetalDark'], [(hoop_x, -cw2 * 0.96, rt - 0.03), (hoop_x, cw2 * 0.96, rt - 0.03)], 0.02)
        tube('cage_diag', coll, M['MetalDark'], [(hoop_x, -cw2 * 0.96, rt - 0.03), (hoop_x, cw2, floor + 0.05)], 0.018)
        tube('cage_dash', coll, M['MetalDark'], [(xw - 0.55, -cw2 * 0.9, rtf), (xw - 0.55, cw2 * 0.9, rtf)], 0.018)
        prim('cylinder', 'extinguisher', coll, M['Caliper_' + spec['id']], loc=(seat_x + 0.20, 0, floor + 0.10), rot=(0, math.pi / 2, 0), radius=0.045, depth=0.30, vertices=24)
    # rear-view mirror
    box('rv_mirror', coll, M['DarkTrim'], (xw - 0.45, 0, rzx(xw - 0.45) - 0.09), (0.012, 0.11, 0.03), bev=0.01)
    # sun visors
    for side in (1, -1):
        box('visor', coll, M['Interior'], (xw - 0.55, side * cw * 0.45, rzx(xw - 0.45) - 0.07), (0.09, 0.18, 0.008), rot=(0, 0.15, 0), bev=0.006)
    hood_cam = (S.x(s_ws) + 0.15, 0.0, S.top(s_ws + 0.03) + 0.13)
    return eye, hood_cam

# ---------------------------------------------------------------- cabin material map
def make_cabin_mat(spec, svals):
    nst = len(svals)
    rs0, rs1 = spec['roof_s']
    pill = spec['pillars']
    s_rear, s_front = svals[0], svals[-1]
    hatch = spec['id'] in ('rally', 'suv')
    def fn(i, j):
        top_dist = abs(j - (CABIN_HALF - 1))
        s = svals[min(i, nst - 1)]
        if top_dist >= 11:
            return 2          # seal below belt (mostly hidden)
        if i < 1 or i >= nst - 2:
            return 0          # closing bands
        if top_dist <= 4:     # roof / screen region
            if rs0 <= s <= rs1:
                return 0
            return 1
        if top_dist == 5:     # side/top transition: A & C pillar strips
            if s > rs1 or s < rs0:
                return 0
        # side windows
        for p in pill:
            if abs(s - p) < 0.012:
                return 0
        if s < rs0 - 0.015:
            return 0          # C/D-pillar (sail panel)
        if s > rs1 + 0.05:
            return 0          # A-pillar side flank
        return 1
    return fn

# ---------------------------------------------------------------- build
def build_car(spec):
    coll = bpy.data.collections.new(spec['id'])
    bpy.context.scene.collection.children.link(coll)
    S = Surf(spec)
    paint = mat('Paint_' + spec['id'], spec['paint'], 0.28, 0.45 if spec['id'] != 'suv' else 0.2, 1.0)
    accent = mat('Accent_' + spec['id'], spec['accent'], 0.4, 0.4, 0.8)
    M['Rim_' + spec['id']] = mat('Rim_' + spec['id'], spec['rimCol'], 0.26, spec['rimMetal'], 0.4)
    M['Caliper_' + spec['id']] = mat('Caliper_' + spec['id'], spec['caliper'], 0.38, 0.3, 0.6)
    body = loft('body', body_stations(spec), coll, [paint])
    subdiv_apply(body, 2)
    stations, svals = cabin_stations(spec)
    # cabin pillar material: SUV uses black pillars (blackout look), others paint
    pillar_m = paint
    cabin = loft('cabin', stations, coll, [pillar_m, M['Glass'], M['DarkTrim']], face_mat_fn=make_cabin_mat(spec, svals))
    subdiv_apply(cabin, 2)
    # wheel hubs
    fxh, rxh = spec['axle'] + spec['wb'] / 2, spec['axle'] - spec['wb'] / 2
    hw = spec['W'] / 2 + spec['poke']
    hubs = [(fxh, hw - spec['tireWf'] * 0.5, spec['tireR']), (fxh, -(hw - spec['tireWf'] * 0.5), spec['tireR']),
            (rxh, hw - spec['tireWr'] * 0.5, spec['tireR']), (rxh, -(hw - spec['tireWr'] * 0.5), spec['tireR'])]
    arch_r = spec['tireR'] + (0.07 if spec['tire'] == 'at' else 0.05)
    for (hx, hy, hz) in hubs[::2]:
        cutter = prim('cylinder', 'arch_cutter', coll, None, loc=(hx, 0, hz), rot=(math.pi / 2, 0, 0),
                      radius=arch_r, depth=spec['W'] + 0.6, vertices=72)
        boolean_cut(body, cutter)
        bpy.data.objects.remove(cutter, do_unlink=True)
    for (hx, hy, hz) in hubs:
        side = 1 if hy > 0 else -1
        lip = prim('torus', 'arch_lip', coll, M['DarkTrim'], loc=(hx, side * (S.hw(hx / spec['L'] + 0.5) - 0.012), hz), rot=(math.pi / 2, 0, 0),
                   major_radius=arch_r - 0.004, minor_radius=0.012, major_segments=64, minor_segments=8)
        keep_upper(lip, hz - 0.02)
        tub = prim('cylinder', 'arch_tub', coll, M['Plastic'], loc=(hx, side * (S.hw(hx / spec['L'] + 0.5) - 0.30), hz), rot=(math.pi / 2, 0, 0),
                   radius=arch_r - 0.006, depth=0.48, vertices=48)
        keep_upper(tub, hz - spec['tireR'] * 0.4)
    # chassis underside (dark) so arches never show sky through
    box('underbody', coll, M['DarkTrim'], (0, 0, S.bot(0.5) + 0.03), (spec['L'] * 0.42, spec['W'] * 0.40, 0.02))
    front_lights(spec, S, coll)
    rear_lights(spec, S, coll)
    common_details(spec, S, coll, paint, accent)
    kit(spec, S, coll, paint, accent, hubs)
    eye, hood_cam = add_interior(spec, S, coll, paint, accent)
    for name, hub in zip(['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'], hubs):
        build_wheel(spec, coll, name, hub, front=name[-2] == 'F')
    # apply leftover modifiers (solidify on stripes)
    for o in coll.objects:
        if o.type == 'MESH' and o.modifiers:
            bpy.context.view_layer.objects.active = o
            for m_ in list(o.modifiers):
                bpy.ops.object.modifier_apply(modifier=m_.name)
    root = bpy.data.objects.new(spec['id'] + '_root', None)
    coll.objects.link(root)
    bpy.context.view_layer.update()
    for obj in list(coll.objects):
        if obj is not root and obj.parent is None:
            obj.parent = root
    meta = dict(hubs=[[round(v, 4) for v in h] for h in hubs], eye=[round(v, 3) for v in eye],
                hood_cam=[round(v, 3) for v in hood_cam])
    return coll, root, meta

def export_car(coll, spec):
    bpy.ops.object.select_all(action='DESELECT')
    for o in coll.objects:
        o.select_set(True)
    path = os.path.join(OUT, f"car_{spec['id']}.glb")
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True,
                              export_apply=True, export_yup=True,
                              export_draco_mesh_compression_enable=True,
                              export_draco_mesh_compression_level=6,
                              export_draco_position_quantization=14,
                              export_draco_normal_quantization=10,
                              export_draco_texcoord_quantization=10)
    return path

def render_lineup(specs, roots):
    scene = bpy.context.scene
    n = len(specs)
    cols = 3 if n > 3 else n
    for i, root in enumerate(roots):
        r, c = divmod(i, cols)
        root.location = ((c - (cols - 1) / 2) * 5.6 + (1 - r) * 1.4, r * 5.0, 0)
        root.rotation_euler = (0, 0, math.radians(ANGLE))
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = SAMPLES
    scene.cycles.device = 'CPU'
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.render.resolution_x = int(1920 * RES)
    scene.render.resolution_y = int((900 if n > 3 else 720) * RES)
    scene.view_settings.view_transform = 'Filmic'
    scene.view_settings.look = 'Medium High Contrast'
    scene.view_settings.exposure = -0.6
    world = bpy.data.worlds.new('W'); scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sky_type = 'NISHITA'
    sky.sun_elevation = math.radians(28); sky.sun_rotation = math.radians(200)
    sky.air_density = 1.0; sky.dust_density = 1.5
    bg = nt.nodes['Background']
    nt.links.new(sky.outputs['Color'], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = 0.22
    sun_data = bpy.data.lights.new('sun', 'SUN'); sun_data.energy = 3.2; sun_data.angle = math.radians(1.5)
    sun = bpy.data.objects.new('sun', sun_data); scene.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(58), 0, math.radians(200 - 90))
    gm = mat('Ground', (0.035, 0.037, 0.04), 0.38, 0.0)
    ground = prim('plane', 'ground', scene.collection, gm, scale=(80, 80, 1))
    cam_data = bpy.data.cameras.new('cam'); cam_data.lens = 32
    cam = bpy.data.objects.new('cam', cam_data); scene.collection.objects.link(cam)
    target = Vector((0.6 if n > 3 else 0.0, 2.4 if n > 3 else 0.0, 0.5))
    cam.location = target + (Vector((1.2, -17.0, 4.8)) if n > 3 else Vector((0.5, -6.5 * max(1, n) ** 0.8, 2.2)))
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    scene.render.filepath = RENDER_OUT
    bpy.ops.render.render(write_still=True)
    print("render done ->", RENDER_OUT, flush=True)

def main():
    clean_scene()
    build_materials()
    specs = [s for s in CARS if not ONLY or s['id'] in ONLY]
    rpath = os.path.join(ROOT, 'blender', 'cars_report.json')
    report = {}
    if ONLY and os.path.exists(rpath):
        report = json.load(open(rpath))
    roots = []
    for spec in specs:
        print(f"=== building {spec['id']} ===", flush=True)
        coll, root, meta = build_car(spec)
        tris = tri_count(list(coll.objects))
        path = export_car(coll, spec)
        size = os.path.getsize(path)
        report[spec['id']] = dict(name=spec['name'], cls=spec['cls'], file=os.path.basename(path), tris=tris, glb_bytes=size,
                                  length=spec['L'], width=spec['W'], wheelbase=spec['wb'], tireR=spec['tireR'],
                                  roof=spec['roof'], paint=[round(c, 3) for c in spec['paint']], stats=spec['stats'],
                                  seats=spec['seats'], rhd=spec['rhd'], **meta)
        roots.append(root)
        print(f"=== {spec['id']}: {tris:,} tris, {size/1e6:.2f} MB ===", flush=True)
    report = {k: report[k] for k in [c['id'] for c in CARS] if k in report}
    with open(rpath, 'w') as f:
        json.dump(report, f, indent=2)
    if not ONLY:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'blender', 'cars.blend'), compress=True)
    if RENDER:
        render_lineup(specs, roots)

if RENDER_ONLY:  # blender -b blender/cars.blend --python blender/build_cars.py -- --render-only
    specs = [s for s in CARS if not ONLY or s['id'] in ONLY]
    roots = [bpy.data.objects[s['id'] + '_root'] for s in specs]
    render_lineup(specs, roots)
else:
    main()
