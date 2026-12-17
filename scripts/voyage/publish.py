"""Publish one complete Cycles run. Masters and intermediate files stay outside the bundle."""
import gzip
import json
import struct
from pathlib import Path
import shutil
import sys

def outline(path):
    """Support points for fitting the orbit camera without reading back the GPU mesh."""
    data = gzip.decompress(path.read_bytes())
    count, = struct.unpack_from('<I', data)
    points = list(struct.iter_unpack('<hhhxx', data[4:4+8*count]))
    result = set()
    for x in range(-2, 3):
        for y in range(-2, 3):
            for z in range(-2, 3):
                if max(abs(x), abs(y), abs(z)) == 2:
                    point = max(points, key=lambda p: x*p[0]+y*p[1]+z*p[2])
                    result.add(tuple(round(v / 64) for v in point))
    return [list(p) for p in sorted(result)]


source = Path(sys.argv[1])
src = Path(__file__).resolve().parents[2] / 'src'
assets = src / 'assets' / 'voyage'
lines = ['// Generated from the Blender cameras by scripts/voyage/publish.py.',
         'export type XYZ = [x: number, y: number, z: number]',
         'export type Gate = [x: number, y: number, focal: number]',
         'export interface Projection {',
         '  views: Gate[]',
         '  outline: XYZ[]',
         '  lamps: [XYZ, XYZ, XYZ][]',
         '  jets: [x: number, y: number, z: number, radius: number][]',
         '}']
files = []
parts = {}
mesh_only = '--mesh-only' in sys.argv
for year in range(1950, 2040, 10):
    parts[year] = json.loads((source/f'{year}.parts.json').read_text())
    if mesh_only:
        files.append(source/f'{year}.bin')
        continue
    rig = json.loads((source/f'{year}.json').read_text())
    if year == 1950:
        camera, turn, orbit = rig['camera'], rig['turn'], rig['orbit']
        lines.extend([f'export const CAMERA: XYZ = {camera}', f'export const TURN = {turn} * Math.PI / 180',
                      'export const ORBIT_VIEWS = ['])
        for name, (azimuth, elevation) in orbit.items():
            lines.append(f"  {{ suffix: '-{name}', azimuth: {azimuth}, elevation: {elevation} }},")
        lines.extend([']', 'export const projections: Record<string, Projection> = {'])
    if (rig['camera'], rig['turn']) != (camera, turn) or rig['orbit'] != orbit or len(rig['views']) != 3 + len(orbit):
        raise ValueError(year)
    suffixes = ['', '-port', '-starboard', *['-'+name for name in orbit]]
    for ext in ['.bin', *[s+ext for s in suffixes for ext in ('.webp', '.png')]]:
        f = source/f'{year}{ext}'
        if not f.is_file():
            raise FileNotFoundError(f)
        files.append(f)
    if len(rig['lamps']) != 3 or not 1 <= len(rig['jets']) <= 4:
        raise ValueError(year)
    points = outline(source/f'{year}.bin')
    lines.extend([f'  {year}: {{', f"    views: {rig['views']},", f'    outline: {points},', '    lamps: ['])
    for section in rig['lamps']:
        lines.append(f'      {[[round(v,4) for v in p] for p in section]},')
    jets = [[round(v,4) for v in p] for p in rig['jets']]
    lines.extend(['    ],', f'    jets: {jets},', '  },'])
lines.extend(['}', ''])
for f in files:
    shutil.copyfile(f, assets/f.name)
(src/'lib'/'voyage'/'parts.json').write_text(json.dumps(parts, indent=2) + '\n')
if not mesh_only:
    (src/'lib'/'voyage'/'projections.ts').write_text('\n'.join(lines))
