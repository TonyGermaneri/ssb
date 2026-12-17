"""Geometry for the Voyage miniatures. X runs aft to bow, Z is up. Units are metres."""
from collections import defaultdict
import math
from math import cos, sin, tau, pi
import random

import bpy
from mathutils import Vector, Matrix

# Paint pigments in scene linear space, metalness and microfacet roughness.
FINISH = {
    'hull': ((.29, .32, .33), .56, .39),
    'slate': ((.115, .145, .17), .63, .43),
    'gun': ((.054, .068, .086), .76, .39),
    'coal': ((.014, .021, .028), .46, .51),
    'steel': ((.4, .43, .46), .91, .29),
    'chrome': ((.64, .69, .75), .96, .16),
    'copper': ((.46, .17, .065), .78, .31),
    'gold': ((.76, .43, .125), .87, .24),
    'sand': ((.48, .375, .245), .38, .44),
    'bone': ((.68, .61, .49), .32, .4),
    'ice': ((.70, .76, .79), .38, .31),
    'rust': ((.52, .093, .02), .35, .46),
    'signal': ((.89, .28, .012), .26, .34),
    'ochre': ((.65, .345, .075), .48, .49),
    'lemon': ((.93, .57, .04), .3, .35),
    'red': ((.59, .025, .013), .28, .32),
    'pool': ((.012, .31, .33), .51, .25),
    'blue': ((.026, .132, .28), .65, .28),
    'pink': ((.65, .035, .14), .36, .29),
    'jade': ((.02, .26, .13), .88, .12),
    'violet': ((.19, .064, .30), .84, .17),
    'glass': ((.012, .05, .079), .81, .105),
}
LIT = {'fire': (1, .33, .065), 'deck': (1, .71, .37), 'port': (1, .024, .008),
       'argon': (.075, .54, 1), 'mint': (.05, 1, .59), 'indigo': (.51, .18, 1), 'white': (.73, .91, 1)}


def panel_tile():
    """Seamless shipyard texture. Recessed butt joints, access hatches and fastener lines."""
    import numpy as np
    rng = random.Random(711)
    n = 1024
    plate = np.full((n, n), .49, dtype=np.float32)
    def panel(x, y, w, h):
        if w > 130 or h > 106 or (min(w,h) > 49 and rng.random() < .5):
            across = w / h > rng.uniform(.9, 1.7)
            k = int((w if across else h) * rng.uniform(.29, .68))
            if across:
                panel(x, y, k, h)
                panel(x+k, y, w-k, h)
            else:
                panel(x, y, w, k)
                panel(x, y+k, w, h-k)
            return
        a = plate[y:y+h, x:x+w]
        a[:] = .14
        a[1:, 1:] = .75
        a[2:, 2:] = rng.uniform(.46, .60)
        a[4::14, 4:6] = .24
        if w > 34 and h > 26 and rng.random() < .32:
            a[7:18, 10:w-7] = .27
            a[8:17:3, 11:w-8] = .61
    panel(0, 0, n, n)
    im = bpy.data.images.new('Hull plating • seams and louvres', n, n, alpha=False)
    im.colorspace_settings.name = 'Non-Color'
    rgba = np.repeat(plate[:,:,None], 4, axis=2)
    rgba[:,:,3] = 1
    im.pixels.foreach_set(rgba.ravel())
    im.pack()
    return im


def materials(age):
    tile = panel_tile()
    mats = {}
    for name in [*FINISH, *LIT]:
        m = bpy.data.materials.new(name)
        mats[name] = m
        m.use_nodes = True
        nt = m.node_tree
        def node(kind, x, y):
            a = nt.nodes.new('ShaderNode' + kind)
            a.location = (x,y)
            return a
        link = nt.links.new
        bs = nt.nodes.get('Principled BSDF')
        bs.location = (450, 0)
        nt.nodes.get('Material Output').location = (780, 0)
        inp = bs.inputs
        if name in LIT:
            m.diffuse_color = (*LIT[name], 1)
            inp['Emission Color'].default_value = m.diffuse_color
            inp['Emission Strength'].default_value = 8 if name != 'port' else 21
            continue
        color, metal, rough = FINISH[name]
        m.diffuse_color = (*color, 1)
        inp['Metallic'].default_value = metal
        inp['Roughness'].default_value = rough
        inp['Base Color'].default_value = (*color, 1)
        if name in ('glass', 'violet', 'jade'):
            inp['Coat Weight'].default_value = .88
            inp['Coat Roughness'].default_value = .065
            inp['Thin Film Thickness'].default_value = 425
            continue
        # All objects use ship coordinates, including the bevelled trim pieces.
        pos = node('NewGeometry', -1370, 0).outputs['Position']
        tex = node('TexImage', -900, 340)
        tex.image = tile
        tex.projection = 'BOX'
        tex.projection_blend = .07
        uv = node('VectorMath', -1140, 340)
        uv.operation = 'SCALE'
        uv.inputs['Scale'].default_value = 1 / (92 if age > .5 else 143)
        link(pos, uv.inputs[0])
        link(uv.outputs[0], tex.inputs[0])
        noise = node('TexNoise', -890, -90)
        noise.inputs['Scale'].default_value = .37
        noise.inputs['Detail'].default_value = 6
        noise.inputs['Roughness'].default_value = .69
        link(pos, noise.inputs[0])
        relief = node('MixRGB', -580, 120)
        relief.inputs[0].default_value = .73
        link(noise.outputs['Fac'], relief.inputs[1])
        link(tex.outputs['Color'], relief.inputs[2])
        wear = age * (.32 if name in ('chrome', 'gold', 'steel') else 1)
        paint = node('ValToRGB', -280, 345)
        for i, (k, value) in enumerate([(.398, 1-.84*wear), (.577, 1+.26*wear)]):
            stop = paint.color_ramp.elements[i]
            stop.position = k
            stop.color = (*(v*value for v in color), 1)
        link(relief.outputs[0], paint.inputs[0])
        link(paint.outputs[0], inp['Base Color'])
        gr = node('MapRange', -265, -10)
        gr.inputs[1].default_value, gr.inputs[2].default_value = .36, .64
        gr.inputs[3].default_value, gr.inputs[4].default_value = rough + .31*wear, rough - .17*wear
        link(noise.outputs[0], gr.inputs[0])
        link(gr.outputs[0], inp['Roughness'])
        bump = node('Bump', 95, -200)
        bump.inputs['Strength'].default_value = .73*wear
        bump.inputs['Distance'].default_value = .51
        link(relief.outputs[0], bump.inputs['Height'])
        link(bump.outputs[0], inp['Normal'])
    return mats


class Yard:
    """Batch geometry by assembly and edge radius, keeping one mesh per batch in the .blend."""
    def __init__(self, year):
        self.rng = random.Random(year)
        self.meshes = defaultdict(lambda: ([], [], [], [], []))
        self.part = None
        self.parts = {}
        self.group = 'Structure'
        self.both_sides = False
        self.mats = materials({1970: .98, 1980: 1, 2030: .64}.get(year, .34))
        self.lamps = [[None]*3 for _ in range(3)]
        self.jets = []

    def part_id(self, key):
        """One-based byte shared by every face of an assembly, including its trim."""
        control, _, name = key.partition(' ')
        if control not in self.parts:
            self.parts[control] = dict(index=len(self.parts)+1, name=name)
        part = self.parts[control]
        if name:
            assert not part['name'] or part['name'] == name, (control, name, part)
            part['name'] = name
        return part['index']

    def mesh(self, verts, faces, m, bevel=0, smooth=False, caps=True):
        vs, fs, ms, ss, ids = self.meshes[(self.group, bevel)]
        # Complete the opposite side of the assembly. Leave the centreline
        # structure, domes and anything already crossing the keel alone.
        if self.both_sides and max(v[1] for v in verts) < -1:
            self.mesh([(x,-y,z) for x,y,z in verts], [f[::-1] for f in faces], m, bevel, smooth, caps)
        idx = len(vs)
        vs.extend(verts)
        part = None if callable(self.part) else self.part_id(self.part)
        for i, f in enumerate(faces if caps else faces[:-2]):
            fs.append(tuple(idx + v for v in f))
            ms.append(m[i] if isinstance(m, list) else m)
            ss.append(smooth and i < len(faces)-2)
            if part is None:
                # Continuous shells have several courses of plating in one loft.
                center = [sum(verts[v][axis] for v in f)/len(f) for axis in range(3)]
                ids.append(self.part_id(self.part(*center)))
            else:
                ids.append(part)

    def build(self):
        for (group, bevel), (verts, faces, materials, smooth, ids) in self.meshes.items():
            mesh = bpy.data.meshes.new(group)
            mesh.from_pydata(verts, [], faces)
            table = {name: i for i, name in enumerate(dict.fromkeys(materials))}
            for name in table:
                mesh.materials.append(self.mats[name])
            mesh.polygons.foreach_set('material_index', [table[n] for n in materials])
            mesh.polygons.foreach_set('use_smooth', smooth)
            mesh.attributes.new('voyage_part', 'INT', 'FACE').data.foreach_set('value', ids)
            obj = bpy.data.objects.new(group, mesh)
            bpy.context.collection.objects.link(obj)
            if bevel:
                b = obj.modifiers.new('Machined edge', 'BEVEL')
                b.width = bevel
                b.segments = 3
                b.harden_normals = True
                b.use_clamp_overlap = False
                b.angle_limit = .32
                obj.modifiers.new('Weighted normals', 'WEIGHTED_NORMAL')
        print('Modelled', sum(len(batch[0]) for batch in self.meshes.values()), 'vertices', flush=True)

    def box(self, p, size, m='hull', b=.35, rot=0):
        x,y,z = p
        a,c,d = (k*.5 for k in size)
        verts = [(x+u*cos(rot)-w*sin(rot), y+v, z+u*sin(rot)+w*cos(rot))
                 for w in (-d,d) for v in (-c,c) for u in (-a,a)]
        self.mesh(verts, [(0,2,3,1),(4,5,7,6),(0,1,5,4),(3,2,6,7),(1,3,7,5),(2,0,4,6)], m, b)

    def beam(self, a, b, width, depth, m='hull', edge=.35):
        x,y,z = Vector(b)-Vector(a)
        self.box((Vector(a)+Vector(b))*.5, (math.hypot(x,z),depth,width), m, edge, math.atan2(z,x))

    def loft(self, rings, m, b=0, smooth=False, caps=True):
        # Cross sections run counter-clockwise about the axis.
        n = len(rings[0])
        faces, materials = [], []
        for j in range(len(rings)-1):
            for i in range(n):
                left, right = j*n+i, j*n+(i+1)%n
                faces.append((left,right,right+n,left+n))
                materials.append(m[j] if isinstance(m,list) else m)
        faces += [tuple(reversed(range(n))), tuple(range(len(rings)*n-n, len(rings)*n))]
        materials += [materials[0], materials[-1]]
        self.mesh([p for ring in rings for p in ring], faces, materials, b, smooth, caps)

    def hull(self, sections, m, n=12, b=0, smooth=False, y=0, phase=.5):
        # station x, half beam, half height, height of waterline
        self.loft([[(x,y-ry*cos((i+phase)*tau/n),z-rz*sin((i+phase)*tau/n)) for i in range(n)]
                   for x,ry,rz,z in sections], m, b, smooth)

    def lathe(self, center, profile, m, axis='X', n=48, smooth=True, caps=True):
        x,y,z = center
        def point(u,r,t):
            if axis == 'X': return (x+u,y+r*cos(t),z+r*sin(t))
            if axis == 'Z': return (x+r*cos(t),y+r*sin(t),z+u)
            return (x+r*cos(t),y-u,z+r*sin(t))
        self.loft([[point(u,r,i*tau/n) for i in range(n)] for u,r in profile], m, smooth=smooth, caps=caps)

    def pipe(self, points, r, m='steel', n=8):
        pts = list(map(Vector, points))
        normals = [(b-a).normalized() for a,b in zip(pts,pts[1:])]
        u = normals[0].orthogonal().normalized()
        rings = []
        for i, p in enumerate(pts):
            direction = (normals[max(0,i-1)]+normals[min(i,len(normals)-1)]).normalized()
            v = direction.cross(u).normalized()
            u = v.cross(direction)
            rings.append([p+r*(cos(j*tau/n)*u+sin(j*tau/n)*v) for j in range(n)])
        self.loft(rings, m, smooth=True)

    def text(self, p, string, h, m='bone', rot=0):
        curve = bpy.data.curves.new(string, 'FONT')
        curve.body = string
        curve.align_x, curve.align_y = 'CENTER', 'CENTER'
        curve.size = h
        curve.space_character = 1.1
        obj = bpy.data.objects.new(string, curve)
        obj['voyage_part'] = self.part_id(self.part)
        bpy.context.collection.objects.link(obj)
        obj.location = p
        obj.rotation_euler = (Matrix.Rotation(-rot, 3, 'Y') @ Matrix.Rotation(pi/2, 3, 'X')).to_euler()
        curve.materials.append(self.mats[m])
        if self.both_sides and p[1] < -1:
            other = obj.copy()
            bpy.context.collection.objects.link(other)
            other.location.y *= -1
            # Rotate the decal to face out so the registration reads correctly.
            other.rotation_euler = (Matrix.Rotation(pi, 3, 'Z') @ Matrix.Rotation(rot, 3, 'Y') @ Matrix.Rotation(pi/2, 3, 'X')).to_euler()

    def lamp(self, section, idx, p, color='deck'):
        self.lamps[section][idx] = p
        self.box(p, (1.9,1.5,1.6), color, .2)

    def light(self, p, color, power, radius):
        if self.both_sides and p[1] < -1:
            self.light((p[0],-p[1],p[2]), color, power, radius)
        l = bpy.data.lights.new('Work light', 'POINT')
        l.color = LIT[color]
        l.energy = power
        l.shadow_soft_size = radius
        obj = bpy.data.objects.new('Work light', l)
        bpy.context.collection.objects.link(obj)
        obj.location = p

    def mast(self, p, h, section):
        x,y,z = p
        self.lathe(p, [(0,h*.079),(h*.4,h*.05),(h*.43,1),(h,.45)], 'steel', 'Z', 12)
        self.lathe((x,y,z+h*.72), [(0,1.3),(2,1.3)], 'rust', 'Z', 12)
        self.lamp(section, 0, (x,y,z+h), 'port')

    def windows(self,x,y,z,num,step=4,w=2.5,h=1.6):
        for i in range(num):
            self.box((x+i*step,y,z),(w,.5,h),self.rng.choice(['deck','deck','white','fire','glass']),0)

    def panels(self, x,y,z,w,h,n,rows,colors=('gun','slate','hull','slate','steel')):
        # Recessed maintenance bay, densely populated with equipment, lights and ducts.
        for row in range(rows):
            left = x-w*.5
            widths = [self.rng.uniform(.45,1.55) for _ in range(n)]
            for a in widths:
                u = a*w/sum(widths)
                v = h/rows
                d = self.rng.uniform(.6,3.7)
                xx, zz = left+u*.5, z+(row-(rows-1)*.5)*v
                left += u
                self.box((xx,y-d*.5,zz),(u*.92,d,v*.91),self.rng.choice(colors),.14)
                if u > 5 and self.rng.random() < .51:
                    self.box((xx,y-d,zz),(u*.65,.7,v*.57),'coal',0)
                    for j in range(4):
                        self.box((xx,y-d-.46,zz+v*(j-1.5)*.13),(u*.62,.32,.38),'steel',0)
                elif self.rng.random() < .17:
                    self.box((xx,y-d,zz),(min(1.4,u*.5),.7,.7),'deck',0)


    def nozzle(self, p, r, trim='steel', core='argon', jets=True):
        x,y,z = p
        if jets:
            self.jets.append((*p, r*.79))
        def profile(rr, mats, caps=True):
            self.lathe(p, [(dx*r, rad*r) for dx,rad in rr], mats, n=64, caps=caps)
        profile([(.60,.44),(.015,.83),(0,.92),(.045,1),(.1,1),(.115,.96),(.76,.8),
                 (.77,.83),(.84,.83),(.85,.79),(1,.78),(1.09,.93),(1.25,.93),(1.32,.73),(3,.71)],
                ['gun','steel',trim,'steel','gun','slate',trim,'steel','gun','coal',trim,'gun','steel','gun'])
        profile([(.45,.53),(.52,.53)], core)
        for d in (.073,.152,.245,.35,.42):
            rad = .82-d*.65
            profile([(d,rad),(d,rad+.023),(d+.03,rad+.023),(d+.03,rad)],core,False)
        for i in range(40):
            t = tau*i/40
            def pt(u,v): return (x+r*u,y+r*v*cos(t),z+r*v*sin(t))
            self.pipe([pt(.11,.962),pt(.76,.8)],r*.013, 'steel' if i%4 else trim)
            self.pipe([pt(1.04,.85),pt(1.42,.85),pt(1.52,.77),pt(2.52,.79)],r*.046,'slate' if i%3 else 'steel')
        for d in (1.54,1.82,2.0,2.4):
            profile([(d,.84),(d+.055,.84)],trim if d==2 else 'steel')
        self.light((x-r*.16,y,z),core, r*r*3, r*.72)
