"""
Re-imports every public/models/car_*.glb in a clean scene and checks:
4 Wheel_* nodes, triangle count, file size, Paint_/LightFront/LightRear materials.
Run: blender -b --python blender/verify_cars.py   (exit code 1 on failure)
"""
import bpy, os, sys, json, glob

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIN_TRIS, MAX_TRIS, MAX_BYTES = 100_000, 250_000, 1_000_000
ok, rows = True, []
for path in sorted(glob.glob(os.path.join(ROOT, 'public', 'models', 'car_*.glb'))):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.import_scene.gltf(filepath=path)
    objs = list(bpy.context.scene.objects)
    wheels = sorted({o.name.split('.')[0] for o in objs if o.name.startswith('Wheel_') and o.type == 'EMPTY'})
    dg = bpy.context.evaluated_depsgraph_get()
    tris = 0
    for o in objs:
        if o.type == 'MESH':
            me = o.evaluated_get(dg).to_mesh(); me.calc_loop_triangles(); tris += len(me.loop_triangles)
            o.evaluated_get(dg).to_mesh_clear()
    mats = {m.name for o in objs if o.type == 'MESH' for m in o.data.materials if m}
    size = os.path.getsize(path)
    has = dict(paint=any(m.startswith('Paint_') for m in mats), lf='LightFront' in mats, lr='LightRear' in mats, glass='Glass' in mats)
    good = len(wheels) == 4 and MIN_TRIS <= tris <= MAX_TRIS and size < MAX_BYTES and all(has.values())
    ok &= good
    rows.append(dict(file=os.path.basename(path), wheels=wheels, tris=tris, bytes=size, meshes=sum(o.type == 'MESH' for o in objs), **has, ok=good))
    # purge for next file
    for block in (bpy.data.meshes, bpy.data.materials):
        for b in list(block):
            if b.users == 0:
                block.remove(b)
print('VERIFY ' + json.dumps(rows, indent=1))
print('VERIFY_RESULT', 'PASS' if ok and len(rows) == 6 else 'FAIL', len(rows), 'files')
sys.exit(0 if ok and len(rows) == 6 else 1)
