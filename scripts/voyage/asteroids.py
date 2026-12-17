"""Sculpt the incoming rocks, bake Cycles occlusion, export spinning WebGL meshes."""
import argparse
import gzip
from pathlib import Path
import struct
import sys

import bpy
import numpy as np

# Long axis, two short axes, extent of planar fractures, impact depth and seed.
BODIES = [
    ('Regolith', (1.05, .91, .83), .13, 1.15, 150),
    ('Basalt', (1.15, .84, .71), .29, .43, 53),
    ('Chondrite', (1.00, .94, .88), .09, 1.40, 384),
    ('Olivine', (1.12, .89, .78), .18, .85, 979),
    ('Iron', (1.06, .97, .80), .15, .78, 134),
    ('Shale', (1.22, .90, .64), .21, .61, 87),
]
WIDTH, RINGS = 512, 256
TAU = 2 * np.pi


def noise(p, scale, lattice):
    """Seamless solid value noise in the rock's own space."""
    q = p * scale
    i = np.floor(q).astype(np.int32)
    t = q - i
    x,y,z = (t*t*(3-2*t)).T
    k = i[:,0] + 317*i[:,1] + 8473*i[:,2]

    def row(base):
        return lattice[base & 65535]*(1-x) + lattice[(base+1) & 65535]*x

    def slice_at(base):
        return row(base)*(1-y) + row(base+317)*y

    return slice_at(k)*(1-z) + slice_at(k+8473)*z


def sculpt(unit, axes, cleavage, impacts, seed):
    rng = np.random.default_rng(seed)
    lattice = rng.uniform(-1, 1, 65536)
    def n(p, scale): return noise(p, scale, lattice)
    def directions(count):
        a = rng.normal(size=(count,3))
        return a / np.linalg.norm(a, axis=1)[:,None]

    # Intersect chipped planes with an ellipsoid. Keep larger fracture faces
    # flat, with step-like strata and crumbled edges running across them.
    p = unit / axes
    radius = 1/np.linalg.norm(p, axis=1)
    for normal in directions(24):
        plane = (1-rng.uniform(-.04,cleavage))/np.maximum(.1, (p*normal).sum(axis=1))
        radius = np.minimum(radius, plane)
    warp = np.stack([n(unit+offset, 3.1) for offset in (13,24,47)], axis=1)
    q = unit + .047*warp
    broad, chips, dust = n(q,2.5), n(q,8), n(q,39)
    strata = (q*directions(1)).sum(axis=1)*19 + 1.6*n(q,5)
    seam = np.abs(n(q,4.5) + .15*n(q,19) + .055*dust)
    ore = np.exp(-(seam/.052)**2) * np.clip(.75 + .65*chips, .18, 1)
    layer = np.tanh(7*np.sin(strata))
    radius += .086*broad + .035*chips + cleavage*.07*layer - .021*ore
    # Narrow shear planes cut across the larger faces. Their offsets and
    # widths stay identical on the fine sculpt and the flight mesh.
    fractures = np.zeros(len(unit))
    for axis in directions(11):
        distance = (q*axis).sum(axis=1) - rng.uniform(-.86,.86)
        radius += cleavage*.093*np.tanh(distance*64)
        fractures += np.exp(-np.abs(distance)*90)
    radius -= .015*fractures

    # Worn impact bowls, ejecta aprons, broken raised rims and central peaks.
    ejecta = np.zeros(len(unit))
    for j, axis in enumerate(directions(122)):
        r = rng.uniform(.21,.39) if j < 6 else rng.uniform(.07,.16) if j < 26 else rng.uniform(.018,.07)
        d2 = np.maximum(0, 2-2*(unit*axis).sum(axis=1))
        near = d2 < (1.7*r)**2
        d = np.sqrt(d2[near])/r * (1 + .062*chips[near] + .024*dust[near])
        bowl = np.maximum(0,1-d*d)**1.25
        rim = np.exp(-((d-.99)/.12)**2)
        peak = np.exp(-(d/.19)**2) if j < 6 else 0
        radius[near] += r * impacts * (.103*rim - .385*bowl + .12*peak)
        ejecta[near] += rim - .73*bowl

    # Angular ridges at smaller scales, right down to individual grains.
    grit = n(q,113)
    ridge = np.abs(n(q,15))
    rubble = np.clip(.80 + .61*broad + .34*ejecta,.2,1)
    radius += rubble*(.027*(.42-ridge) + .012*dust) + .005*grit
    value = (.546 + .11*broad + .075*chips - .13*ridge + .13*dust + .20*grit + .083*ejecta
             + .04*layer - .18*fractures)
    return unit*radius[:,None], np.column_stack((value,ore,grit*.5+.5))


def coordinates(mesh):
    xyz = np.empty((len(mesh.vertices),3),np.float32)
    mesh.vertices.foreach_get('co',xyz.ravel())
    return xyz.astype(np.float64)/np.linalg.norm(xyz,axis=1)[:,None]


def texture(grid, data):
    # Longitude wraps, both poles are represented by a full row.
    u,v = grid
    a = np.empty((RINGS+1,WIDTH,4),np.uint8)
    a[v,u] = np.rint(np.clip(data,0,1)*255).astype(np.uint8)
    for pole in (0,RINGS):
        a[pole] = a[pole,u[v==pole][0]]
    return a.tobytes()


def bake(body):
    name, axes, cleavage, impacts, seed = body
    bpy.ops.mesh.primitive_uv_sphere_add(segments=WIDTH, ring_count=RINGS)
    obj = bpy.context.object
    mesh = obj.data
    obj.name = mesh.name = name
    obj.location.x = 3*BODIES.index(body)
    unit = coordinates(mesh)
    u = np.rint(np.arctan2(unit[:,1], unit[:,0])*WIDTH/TAU).astype(int) % WIDTH
    v = np.rint(np.arccos(unit[:,2])*RINGS/np.pi).astype(int)
    assert len(np.unique(v*WIDTH+u)) == len(unit)
    xyz, material = sculpt(unit,axes,cleavage,impacts,seed)
    # Match the field's clickable radius while retaining each silhouette.
    scale = 1.19 / np.linalg.norm(xyz,axis=1).max()
    xyz *= scale
    mesh.vertices.foreach_set('co',xyz.astype(np.float32).ravel())
    mesh.update()
    stone = bpy.data.materials.new(name)
    mesh.materials.append(stone)
    mesh.color_attributes.new('Occlusion','FLOAT_COLOR','POINT')
    bpy.ops.object.shade_smooth()
    bpy.ops.object.bake(type='AO')
    ao = np.empty((len(unit),4),np.float32)
    mesh.color_attributes['Occlusion'].data.foreach_get('color',ao.ravel())
    assert .3 < ao[:,0].mean() < .99, (name,ao[:,0].mean())
    normals = np.empty_like(unit,dtype=np.float32)
    mesh.vertices.foreach_get('normal',normals.ravel())
    surface = texture((u,v),np.column_stack((.5+.5*normals, np.linalg.norm(xyz,axis=1)/1.25)))
    minerals = texture((u,v),np.column_stack((material,ao[:,0])))

    # Leave the high resolution master editable with a stone material.
    albedo, ore, _ = material.T
    rgb = albedo[:,None]**2 * np.array([.65,.58,.51]) + ore[:,None]*[.14,.085,.024]
    paint = mesh.color_attributes.new('Minerals','FLOAT_COLOR','POINT')
    paint.data.foreach_set('color',np.column_stack((rgb,np.ones(len(unit)))).astype(np.float32).ravel())
    stone.use_nodes = True
    nodes = stone.node_tree.nodes
    pigment = nodes.new('ShaderNodeVertexColor')
    pigment.layer_name = 'Minerals'
    pigment.location = (-420,40)
    bsdf = nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = .81
    stone.node_tree.links.new(pigment.outputs[0],bsdf.inputs['Base Color'])
    obj.hide_render = True  # Exclude this body from the following bakes.
    bpy.ops.object.select_all(action='DESELECT')
    print(name, 'Cycles AO', round(float(ao[:,0].mean()),3), flush=True)
    return surface, minerals, scale


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--blend',type=Path)
    parser.add_argument('--samples',type=int,default=48)
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.render.bake.target = 'VERTEX_COLORS'
    scene.cycles.samples = args.samples
    # All models share the same icosphere topology. Only positions vary.
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=5)
    obj = bpy.context.object
    mesh = obj.data
    unit = coordinates(mesh)
    mesh.calc_loop_triangles()
    triangles = np.empty((len(mesh.loop_triangles),3),np.uint32)
    mesh.loop_triangles.foreach_get('vertices',triangles.ravel())
    bpy.data.objects.remove(obj,do_unlink=True)
    header = struct.pack('<4s5I',b'AST1',len(BODIES),len(unit),len(triangles)*3,WIDTH,RINGS+1)
    positions, surface, minerals = [], [], []
    for body in BODIES:
        maps, colors, scale = bake(body)
        xyz,_ = sculpt(unit,*body[1:])
        positions.append(np.rint(xyz*scale*16384).astype('<i2').tobytes())
        surface.append(maps)
        minerals.append(colors)
    raw = header + triangles.astype('<u2').tobytes() + b''.join(positions+surface+minerals)
    args.out.write_bytes(gzip.compress(raw,compresslevel=6,mtime=0))
    if args.blend:
        for obj in scene.objects:
            obj.hide_render = False
        bpy.ops.wm.save_as_mainfile(filepath=str(args.blend.resolve()),compress=True)
    print('Exported',args.out,len(BODIES),'asteroids',len(triangles),'triangles each')


if __name__ == '__main__':
    main()
