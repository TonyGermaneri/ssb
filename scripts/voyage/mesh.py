"""Compact indexed hull for WebGL. Positions are signed 1/64 metre units."""
import gzip
import struct

import bpy
import numpy as np


def export_mesh(path):
    graph = bpy.context.evaluated_depsgraph_get()
    verts, indices, parts = [], [], []
    count = 0
    for obj in bpy.context.scene.objects:
        if obj.type not in ('MESH', 'FONT'):
            continue
        # The film carries sub-pixel edge treatments. Keep larger machined
        # edges, individual ducts, antennae, windows and lettering in geometry.
        bevel = next((m for m in obj.modifiers if m.type == 'BEVEL'), None)
        source = obj.evaluated_get(graph) if obj.type == 'FONT' or (bevel and bevel.width >= .75) else obj
        mesh = source.to_mesh()
        try:
            mesh.calc_loop_triangles()
            points = np.empty((len(mesh.vertices), 3), np.float32)
            mesh.vertices.foreach_get('co', points.ravel())
            world = np.array(obj.matrix_world)
            xyz = np.rint((points @ world[:3,:3].T + world[:3,3]) * 64)
            assert np.max(np.abs(xyz)) < 32768
            faces = np.empty((len(mesh.loop_triangles), 3), np.uint32)
            mesh.loop_triangles.foreach_get('vertices', faces.ravel())
            # A pigment for recesses hidden from all film cameras.
            palette = np.array([m.diffuse_color[:3] for m in mesh.materials])
            mat = np.empty(len(faces), np.int32)
            mesh.loop_triangles.foreach_get('material_index', mat)
            rgb = np.rint(np.sqrt(palette[mat]) * 31).astype(np.uint16)
            paint = np.zeros(len(points), np.uint16)
            paint[faces] = ((rgb[:,0] << 10) | (rgb[:,1] << 5) | rgb[:,2])[:,None]
            # Preserve the exact Cycles surfaces. Split only the indexed vertices
            # shared across control boundaries, after bevels have been applied.
            if obj.type == 'FONT':
                ids = np.full(len(faces), obj['voyage_part'], np.uint8)
            else:
                tags = np.empty(len(mesh.polygons), np.int32)
                mesh.attributes['voyage_part'].data.foreach_get('value', tags)
                poly = np.empty(len(faces), np.int32)
                mesh.loop_triangles.foreach_get('polygon_index', poly)
                ids = tags[poly]
            assert ids.min() >= 1 and ids.max() <= 27, obj.name
            keys, inverse = np.unique((faces << 8) | ids[:,None].astype(np.uint32), return_inverse=True)
            verts.append(np.column_stack((xyz.astype('<i2'),paint.view('<i2')))[keys >> 8])
            parts.append(keys.astype(np.uint8))
            indices.append(inverse.reshape(-1,3) + count)
            count += len(keys)
        finally:
            source.to_mesh_clear()
    # Header, interleaved XYZ/pigment, part bytes and aligned 32-bit indices.
    raw = (struct.pack('<I', count) + np.concatenate(verts).tobytes() +
           np.concatenate(parts).tobytes() + bytes(-count % 4) + np.concatenate(indices).astype('<u4').tobytes())
    path.write_bytes(gzip.compress(raw, compresslevel=6, mtime=0))
    print('Exported', path.name, count, 'vertices', flush=True)
