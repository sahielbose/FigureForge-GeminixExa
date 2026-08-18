#!/usr/bin/env python3
"""Stage 5 - print reality check. Loads a mesh, checks watertight/manifold,
auto-repairs holes, scales to a 75mm-tall figurine, and costs it out.
Usage: printcheck.py <mesh-path>   ->  JSON on stdout"""
import json
import sys

TARGET_HEIGHT_MM = 75.0
PLA_DENSITY_G_CM3 = 1.24
INFILL_FACTOR = 0.20
COST_PER_GRAM = 0.025
MINUTES_PER_GRAM = 1.8


def main(path: str) -> dict:
    import trimesh
    from trimesh import repair

    loaded = trimesh.load(path, force="mesh", process=False)
    if isinstance(loaded, trimesh.Scene):
        loaded = trimesh.util.concatenate(
            [g for g in loaded.geometry.values() if isinstance(g, trimesh.Trimesh)]
        )
    if not isinstance(loaded, trimesh.Trimesh) or loaded.faces.shape[0] == 0:
        raise ValueError("no triangles in mesh")

    mesh = loaded
    watertight_before = bool(mesh.is_watertight)
    method = "none"

    # pass 1: merge duplicate vertices, drop degenerate/duplicate faces, fill holes, fix normals
    mesh.merge_vertices()
    mesh.update_faces(mesh.nondegenerate_faces())
    mesh.update_faces(mesh.unique_faces())
    mesh.remove_unreferenced_vertices()
    repair.fix_winding(mesh)
    repair.fix_inversion(mesh)
    repair.fix_normals(mesh)
    if not mesh.is_watertight:
        method = "cleanup"
        repair.fill_holes(mesh)

    # pass 2: generated meshes arrive as many disconnected shells. Keep the main body,
    # discard the print debris, and retry the hole fill on what is left.
    if not mesh.is_watertight and mesh.body_count > 1:
        parts = mesh.split(only_watertight=False)
        if len(parts):
            main = max(parts, key=lambda p: p.area)
            if main.faces.shape[0] > mesh.faces.shape[0] * 0.4:
                mesh = main
                method = "largest-shell"
                repair.fill_holes(mesh)
                repair.fix_normals(mesh)

    # pass 3: still open -> voxel-solidify. This is what a slicer does with a messy mesh:
    # rasterise to a solid grid and re-surface it, which is watertight by construction.
    if not mesh.is_watertight:
        pitch = float(max(mesh.extents)) / 160.0
        solid = mesh.voxelized(pitch=pitch).fill().marching_cubes
        solid.merge_vertices()
        repair.fix_normals(solid)
        if solid.is_watertight and solid.faces.shape[0] > 0:
            mesh = solid
            method = "voxel-solidify"

    watertight = bool(mesh.is_watertight)
    manifold = bool(mesh.is_winding_consistent)
    repaired = watertight and not watertight_before

    extents = mesh.extents  # x, y, z
    height_axis = float(extents[1]) if float(extents[1]) > 1e-9 else float(max(extents))
    scale = TARGET_HEIGHT_MM / height_axis
    mesh.apply_scale(scale)

    vol_mm3 = abs(float(mesh.volume))
    if not watertight or vol_mm3 <= 0.0:
        # open mesh: volume is undefined, so this is an estimate and watertight=False flags it
        vol_mm3 = abs(float(mesh.convex_hull.volume)) * 0.55

    volume_cm3 = vol_mm3 / 1000.0
    grams = volume_cm3 * PLA_DENSITY_G_CM3 * INFILL_FACTOR
    return {
        "watertight": watertight,
        "manifold": manifold,
        "repaired": repaired,
        "repairMethod": method,
        "volumeCm3": round(volume_cm3, 2),
        "grams": round(grams, 2),
        "materialCost": round(grams * COST_PER_GRAM, 2),
        "printMinutes": round(grams * MINUTES_PER_GRAM, 1),
        "heightMm": round(float(mesh.extents[1]), 1),
        "faces": int(mesh.faces.shape[0]),
    }


if __name__ == "__main__":
    try:
        print(json.dumps(main(sys.argv[1])))
    except Exception as exc:  # surfaced to the UI as a badge, never swallowed
        print(json.dumps({"error": f"{type(exc).__name__}: {exc}"}))
        sys.exit(0)
