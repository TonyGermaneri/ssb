# Voyage shipyard

The nine exteriors are original Blender models. `ships.py` builds the individual ships and `yard.py` supplies geometry, procedural materials and lights. The production build needs only the exported assets. Blender is an offline art tool.

## Rebuilding the fleet

Run these commands from the repository root with Blender 5.3 and Python 3. The first one uses Cycles on Apple Silicon. Omit `--metal` for CPU rendering.

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python scripts/voyage/render.py -- --out voyage-masters.local --metal --blend --samples 48
python3 scripts/voyage/publish.py voyage-masters.local
npm test -- src/lib/voyage/fleet.test.ts
```

Use a dedicated output folder. The render writes temporary EXRs and reads them back to pack the surface maps. With `--blend`, the editable scene for each year includes the packed plating texture, materials, camera and lighting. It is saved before attaching the export compositor. Preview a single model in another folder with `--years 1980 --width 1260 --samples 8`. Publish only full-size renders.

## Rebuilding the asteroids

Run this separately from the fleet render. Omit `--blend` to skip saving the six editable sculpts.

```sh
mkdir -p voyage-masters.local
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python scripts/voyage/asteroids.py -- --out src/assets/voyage/asteroids.bin --blend voyage-masters.local/asteroids.blend
npm test -- src/lib/voyage/asteroids.test.ts
```

Each sculpt supplies a 5,120-triangle mesh and two 512 × 257 maps. Cycles bakes ambient occlusion on the high-resolution surface. The first map stores object-space normals and radius. The second stores albedo, mineral veins, grit and occlusion. The shader traces shadows across the radius map as the asteroid tumbles. The garden pod variant lights up the veins.

Only `asteroids.bin` ships with the instrument. The gzip payload starts with `AST1` and five little-endian uint32 values for body count, vertex count, index count, width and height. Shared uint16 triangle indices precede the per-body signed int16 XYZ positions in units of 1/16384 of the field radius. The two RGBA8 texture arrays follow in map order.

## Flight geometry and cameras

`mesh.py` exports the Blender geometry with large bevels, pipes and lettering. Each gzip-compressed `.bin` starts with a little-endian uint32 vertex count. Each vertex contains three signed 16-bit coordinates in 1/64 metre units and one RGB555 pigment. An array of one unsigned byte per vertex follows the vertex records. These are one-based part indices. Zero padding aligns the remaining uint32 triangle indices to a four-byte boundary. The GPU uses the pigment in recesses hidden from all eight cameras.

The film gate spans 700 units at 9:4, measured from the top left. Cycles traces the finished lighting into an RGBA WebP from the original camera and two cameras at ±20° yaw. Five more cameras face the stern, opposite flank, bow, top and underside. Each lossless PNG stores signed camera-space normal X and Y in red and green and camera-relative depth in blue. The focus plane is at 0. Depth spans ±288 metres for the centre camera and ±384 metres for the side views. Each production map is half the width and height of its render.

`publish.py` copies the mesh and sixteen textures for each ship. It writes the camera gates, lamp locations and nozzle geometry to `src/lib/voyage/projections.ts`. It also extracts extremal points for framing the hull at high elevations. Keep these assets together. Only use `--angles-only` or `--orbit-only` to reuse existing exposures of unchanged geometry in the same output folder.

## Playback

`flight.ts` integrates VCO levels, frequency bands and attacks into the ship's heading, climb and bank. `camera.ts` maintains the operator's viewing angle separately from flight. `rig.ts` projects the model, beam targets, exhaust and playable controls through one camera. The approximate bounds in `fleet.ts` affect only the mist.

In `course.ts`, the velocity follows the ship's local +X axis with a short lag. The distance travelled moves the eye through fixed star and dust volumes. The same displacement moves rocks relative to the ship in Blender metres. Beam captures use those positions and the ports' world coordinates before projection, so moving the camera cannot trigger a new sound.

The hull shader checks the film depths to select the correct surfaces as engine banks, decks and fittings pass in front of each other. The rocks, exhaust and lamps share the hull's depth buffer. The sky and foreground passes use the same camera and film gate. Only the selected ship needs to be resident on the GPU. The centre film keeps the instrument playable while loading or without WebGL2.

## Playable assemblies

In `ships.py`, set `s.part` before building an assembly. For example, `s.part = '2.perform Cargo 02'` binds the geometry to VCO 2's PERFORM control. Use `'2.perform'` again for its rails, lights and decals. On continuous lofts a function of the face centre can select a course of plating. Each ship needs eight XY controls and one garden per VCO. The Blender face attribute `voyage_part` survives bevels. The exporter duplicates shared vertices at control boundaries to keep each triangle on one control.

When changing bindings on existing geometry, rebuild and publish only the meshes and `parts.json` together.

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python scripts/voyage/render.py -- --out voyage-masters.local/bindings --mesh-only
python3 scripts/voyage/publish.py voyage-masters.local/bindings --mesh-only
npm test -- src/lib/voyage
```

`HullPicker` casts through the current film gate and returns the nearest triangle's part index. The same index drives the WebGL exposure lift. An optional `travel` in metres gives a loose assembly such as a cargo pod a limited stroke during a drag. Its paint is sampled at the original model coordinates so the registration moves with it. Fixed plating stays attached to the hull.
