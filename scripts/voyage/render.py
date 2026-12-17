"""Blender background entry point for the Voyage film and deferred lighting maps."""
import argparse
import json
import math
from pathlib import Path
import struct
import sys
import zlib

import bpy
from mathutils import Matrix, Vector
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from yard import Yard
from mesh import export_mesh
import ships

parser = argparse.ArgumentParser()
parser.add_argument('--out', type=Path, required=True)
parser.add_argument('--years', nargs='+', type=int, default=list(range(1950,2040,10)))
parser.add_argument('--width', type=int, default=2808)
parser.add_argument('--samples', type=int, default=32)
parser.add_argument('--angles-only', action='store_true', help='Keep existing central film, update mesh and side views')
parser.add_argument('--orbit-only', action='store_true', help='Reuse the three original exposures of unchanged ships')
parser.add_argument('--metal', action='store_true')
parser.add_argument('--blend', action='store_true')
parser.add_argument('--mesh-only', action='store_true', help='Rebuild control assignments on unchanged geometry')
args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
args.out = args.out.resolve()
args.out.mkdir(exist_ok=True, parents=True)
if args.width % 18:
    parser.error('Width must be a multiple of 18 (9:4 full resolution, 2:1 downsample).')

def light(name, p, color, watts, w, h):
    data = bpy.data.lights.new(name, 'AREA')
    data.energy = watts
    data.color = color
    data.shape = 'RECTANGLE'
    data.size, data.size_y = w,h
    lamp = bpy.data.objects.new(name,data)
    bpy.context.collection.objects.link(lamp)
    lamp.location = p
    lamp.rotation_euler = (-Vector(p)).to_track_quat('-Z','Y').to_euler()

CAMERA = (-793,-1510,316)
TURN = 20
# Absolute azimuth measured from -Y towards -X, then elevation above XY.
ORBIT = {'stern': (90, 0), 'far': (180, 2), 'bow': (-90, 0), 'top': (0, 80), 'belly': (0, -80)}


def rig(scene, year):
    # Large strip sources for grazing, elongated reflections on the metal.
    light('Binary • amber', (565,-202,395), (1,.79,.57), 11700000,74,56)
    light('Binary • blue rim', (-171,391,221), (.47,.72,1), 15700000,655,49)
    light('Planet bounce', (-60,-166,-395), (.27,.51,.84), 920000,638,208)
    light('Camera fill', (-487,-559,162), (.72,.86,1), 1520000,374,206)
    if year == 1980:
        # Low grazing sun on the tug. Let the sodium work lamps light the near side.
        bpy.data.lights['Camera fill'].energy *= .43
        bpy.data.lights['Planet bounce'].energy *= .51
        bpy.data.lights['Binary • amber'].energy *= .67
        bpy.data.lights['Binary • blue rim'].energy *= .91
        scene.view_settings.exposure = -.42
        light('Moon rim', (482,291,73), (.84,.92,1), 9500000,102,187)
    light('Hot edge', (-437,61,-101), (1,.48,.23), 1330000,74,327)
    scene.world = bpy.data.worlds.new('Space')
    # Planet below and a luminous band of interstellar dust behind the camera.
    scene.world.use_nodes = True
    nt = scene.world.node_tree
    bg = nt.nodes.get('Background')
    space = nt.nodes.new('ShaderNodeTexCoord')
    separate = nt.nodes.new('ShaderNodeSeparateXYZ')
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 6.8
    noise.inputs['Detail'].default_value = 7
    noise.inputs['Roughness'].default_value = .71
    edge = nt.nodes.new('ShaderNodeMath')
    edge.operation = 'MULTIPLY_ADD'
    edge.inputs[1].default_value = .21
    add = nt.nodes.new('ShaderNodeMath')
    add.operation = 'ADD'
    add.inputs[0].default_value = .59
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    stops = ramp.color_ramp.elements
    stops[0].color = (.001,.002,.006,1)
    stops[1].color = (.022,.044,.085,1)
    for pos, color in [(.32,(.005,.01,.018)),(.49,(.024,.068,.15)),(.54,(.85,1.36,2.1)),
                       (.556,(.11,.28,.46)),(.58,(.03,.085,.135)),(.72,(.008,.02,.042))]:
        stops.new(pos).color = (*color,1)
    nt.links.new(space.outputs['Normal'],noise.inputs[0])
    nt.links.new(space.outputs['Normal'],separate.inputs[0])
    nt.links.new(noise.outputs['Fac'],edge.inputs[0])
    nt.links.new(separate.outputs['Z'],edge.inputs[2])
    nt.links.new(edge.outputs[0],add.inputs[1])
    nt.links.new(add.outputs[0],ramp.inputs[0])
    nt.links.new(ramp.outputs[0],bg.inputs[0])
    for i,node in enumerate((space,separate,noise,edge,add,ramp)):
        node.location = (-1450+i*235,-260 if node == noise else 0)

    camera = scene.camera = bpy.data.objects.new('Anamorphic',bpy.data.cameras.new('Anamorphic'))
    bpy.context.collection.objects.link(camera)
    camera.data.clip_end = 4500


def frame(scene, yard, angle, orbit):
    camera = scene.camera
    if orbit:
        a, e = map(math.radians, ORBIT[orbit])
        camera.location = Vector((-math.sin(a)*math.cos(e), -math.cos(a)*math.cos(e), math.sin(e))) * Vector(CAMERA).length
    else:
        camera.location = Matrix.Rotation(math.radians(-angle), 3, 'Z') @ Vector(CAMERA)
    camera.rotation_euler = (-camera.location).to_track_quat('-Z','Y').to_euler()
    bpy.context.view_layer.update()
    basis = np.array(camera.matrix_world.to_3x3())
    xyz = np.concatenate([np.asarray(batch[0]) for batch in yard.meshes.values()])
    local = (xyz-camera.location[:]) @ basis
    bounds = local[:,:2] / -local[:,2:]
    low,high = bounds.min(0),bounds.max(0)
    scale = min(665/(high[0]-low[0]), 293/(high[1]-low[1]))
    camera.data.lens = camera.data.sensor_width*scale/700
    camera.data.shift_x,camera.data.shift_y = (low+high)*.5*scale/700
    bpy.context.view_layer.update()
    return basis, [round(float(v),5) for v in (350-camera.data.shift_x*700, 1400/9+camera.data.shift_y*700, scale)]


def passes(scene, year):
    view = bpy.context.view_layer
    view.use_pass_normal = view.use_pass_position = True
    comp = scene.compositing_node_group = bpy.data.node_groups.new('Surface', 'CompositorNodeTree')
    layers = comp.nodes.new('CompositorNodeRLayers')
    comp.interface.new_socket(name='Image',in_out='OUTPUT',socket_type='NodeSocketColor')
    out = comp.nodes.new('NodeGroupOutput')
    out.location = (510,200)
    comp.links.new(layers.outputs['Image'],out.inputs[0])
    file = comp.nodes.new('CompositorNodeOutputFile')
    file.directory = str(args.out)
    file.file_name = f'{year}-'
    file.location = (450,-100)
    file.format.media_type = 'IMAGE'
    file.format.file_format = 'OPEN_EXR'
    file.format.color_depth = '32'
    file.file_output_items.clear()
    for name in ['Normal','Position']:
        file.file_output_items.new('RGBA',name)
        comp.links.new(layers.outputs[name], file.inputs[name])

def png(path, rgb):
    def chunk(t,b):
        return struct.pack('>I',len(b))+t+b+struct.pack('>I',zlib.crc32(t+b))
    h,w,_ = rgb.shape
    scan = np.zeros((h,w*3+1),np.uint8)
    scan[:,1:] = (rgb-np.roll(rgb,1,axis=1)).reshape(h,-1)
    scan[:,0], scan[:,1:4] = 1,rgb[:,0,:]
    path.write_bytes(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))
                     +chunk(b'IDAT',zlib.compress(scan.tobytes(),9))+chunk(b'IEND',b''))

def surface(year, basis, width, depth):
    def read(name):
        f = args.out/f'{year}-{name}.exr'
        im = bpy.data.images.load(str(f))
        a = np.empty((im.size[1], im.size[0], 4), dtype=np.float32)
        im.pixels.foreach_get(a.ravel())
        bpy.data.images.remove(im)
        f.unlink()
        return a[::-1,:,:3]
    normal = read('Normal')
    position = read('Position')
    # Reconstruct positive Z from X/Y at runtime. B is camera-space depth in metres.
    camera = normal @ basis.astype(np.float32)
    camera[:,:,1] *= -1
    camera[:,:,2] = (position @ basis[:,2].astype(np.float32))/depth
    if width >= 1440:
        h,w = camera.shape[:2]
        camera = camera.reshape(h//2,2,w//2,2,3).mean((1,3))
    png(args.out/f'{year}.png', np.clip(np.rint((camera+1)*127.5),0,255).astype('uint8'))

def render(year):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = args.samples
    scene.cycles.adaptive_threshold = .012
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.cycles.sample_clamp_indirect = 4
    if args.metal:
        pref = bpy.context.preferences.addons['cycles'].preferences
        pref.compute_device_type = 'METAL'
        pref.refresh_devices()
        assert any(d.type == 'METAL' for d in pref.devices)
        for d in pref.devices:
            d.use = d.type == 'METAL'
        scene.cycles.device = 'GPU'
    scene.render.resolution_x = args.width
    scene.render.resolution_y = args.width*4//9
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.render.image_settings.file_format = 'WEBP'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.image_settings.quality = 97
    yard = Yard(year)
    ships.FLEET[year](yard)
    ships.fittings(yard, year)
    yard.build()
    pads = ('perform', 'grain', 'lfo', 'fx', 'pitch', 'texture', 'echo', 'tone', 'garden')
    expected = {f'{v}.{p}' for v in (1,2,3) for p in pads}
    assert set(yard.parts) == expected, (year, expected.symmetric_difference(yard.parts))
    assert all(p['name'] for p in yard.parts.values()), yard.parts
    (args.out/f'{year}.parts.json').write_text(json.dumps(yard.parts, indent=2))
    export_mesh(args.out/f'{year}.bin')
    if args.mesh_only:
        return
    rig(scene, year)
    info = dict(camera=CAMERA, turn=TURN, orbit=ORBIT, views=[], lamps=yard.lamps, jets=yard.jets)
    for suffix, angle in [('', 0), ('-port', -TURN), ('-starboard', TURN), *[('-'+key, None) for key in ORBIT]]:
        orbit = suffix[1:] if angle is None else None
        basis, view = frame(scene, yard, angle, orbit)
        info['views'].append(view)
        if not suffix and args.blend:
            bpy.ops.wm.save_as_mainfile(filepath=str(args.out/f'{year}.blend'),compress=True)
        if (not suffix and args.angles_only) or (not orbit and args.orbit_only):
            continue
        width = min(args.width, 1620 if orbit else 2016) if suffix else args.width
        name = f'{year}{suffix}'
        scene.render.resolution_x = width
        scene.render.resolution_y = width*4//9
        scene.render.filepath = str(args.out/f'{name}.webp')
        passes(scene, name)
        bpy.ops.render.render(write_still=True)
        surface(name, basis, width, 384 if suffix else 288)
    (args.out/f'{year}.json').write_text(json.dumps(info,indent=2)+'\n')


for year in args.years:
    render(year)
