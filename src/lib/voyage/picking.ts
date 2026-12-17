import { DISTANCE, type Rig } from './rig'

export function unpackMesh(data: ArrayBuffer) {
  const count = new DataView(data).getUint32(0, true)
  const ids = 4 + 8 * count
  const offset = ids + Math.ceil(count / 4) * 4
  if (!count || offset >= data.byteLength || (data.byteLength - offset) % 12) throw new Error('Invalid Voyage mesh')
  return {
    vertices: new Uint8Array(data, 4, 8 * count),
    parts: new Uint8Array(data, ids, count),
    indices: new Uint32Array(data, offset),
  }
}

const BLOCK = 64 * 3

/** Cast a ray through exactly the triangles uploaded to WebGL. Consecutive
 * Blender triangles usually belong to the same fitting, so a small bounding
 * box per block skips almost all of them without a GPU readback. */
export class HullPicker {
  private readonly points: Int16Array
  private readonly bounds: Int16Array
  private readonly mesh: ReturnType<typeof unpackMesh>

  constructor(data: ArrayBuffer) {
    const mesh = this.mesh = unpackMesh(data)
    const p = this.points = new Int16Array(data, 4, mesh.parts.length * 4)
    const b = this.bounds = new Int16Array(Math.ceil(mesh.indices.length / BLOCK) * 6)
    for (let i = 0, k = 0; i < mesh.indices.length; i += BLOCK, k += 6) {
      b[k] = b[k+1] = b[k+2] = 32767
      b[k+3] = b[k+4] = b[k+5] = -32768
      for (let j = i; j < Math.min(i + BLOCK, mesh.indices.length); j++) {
        const v = mesh.indices[j] * 4
        for (let a = 0; a < 3; a++) {
          b[k+a] = Math.min(b[k+a], p[v+a])
          b[k+a+3] = Math.max(b[k+a+3], p[v+a])
        }
      }
    }
  }

  /** Film coordinates (700 units across), returning 0 for open space. */
  pick({ view: m, gate }: Rig, u: number, v: number, inFrontOf = -Infinity): number {
    const x = (u - gate[0])/gate[2], y = (v - gate[1])/gate[2]
    // Transpose the orthonormal view matrix. Work in the file's 1/64 m units.
    const d = DISTANCE * 64
    const ox = m[2]*d, oy = m[5]*d, oz = m[8]*d
    const dx = m[0]*x + m[1]*y - m[2]
    const dy = m[3]*x + m[4]*y - m[5]
    const dz = m[6]*x + m[7]*y - m[8]
    const ix = 1/(dx || 1e-15), iy = 1/(dy || 1e-15), iz = 1/(dz || 1e-15)
    const p = this.points, b = this.bounds, { indices, parts } = this.mesh
    let best = d - inFrontOf * 64, part = 0
    for (let i = 0, k = 0; i < indices.length; i += BLOCK, k += 6) {
      const x0 = (b[k]-ox)*ix, x1 = (b[k+3]-ox)*ix
      const y0 = (b[k+1]-oy)*iy, y1 = (b[k+4]-oy)*iy
      const z0 = (b[k+2]-oz)*iz, z1 = (b[k+5]-oz)*iz
      if (Math.max(0, Math.min(x0,x1), Math.min(y0,y1), Math.min(z0,z1)) >
          Math.min(best, Math.max(x0,x1), Math.max(y0,y1), Math.max(z0,z1))) continue
      // Double-sided Möller–Trumbore. Match the renderer's depth test,
      // including the backs of thin rails and the insides of engine bells.
      for (let j = i; j < Math.min(i + BLOCK, indices.length); j += 3) {
        const a = indices[j]*4, b = indices[j+1]*4, c = indices[j+2]*4
        const ex = p[b]-p[a], ey = p[b+1]-p[a+1], ez = p[b+2]-p[a+2]
        const fx = p[c]-p[a], fy = p[c+1]-p[a+1], fz = p[c+2]-p[a+2]
        const hx = dy*fz-dz*fy, hy = dz*fx-dx*fz, hz = dx*fy-dy*fx
        const det = ex*hx + ey*hy + ez*hz
        if (Math.abs(det) < 1e-8) continue
        const sx = ox-p[a], sy = oy-p[a+1], sz = oz-p[a+2]
        const r = (sx*hx + sy*hy + sz*hz)/det
        if (r < 0 || r > 1) continue
        const qx = sy*ez-sz*ey, qy = sz*ex-sx*ez, qz = sx*ey-sy*ex
        const t = (dx*qx + dy*qy + dz*qz)/det
        if (t < 0 || r+t > 1) continue
        const distance = (fx*qx + fy*qy + fz*qz)/det
        if (distance > 0 && distance < best) {
          best = distance
          part = parts[indices[j]]
        }
      }
    }
    return part
  }
}
