"""
Blender 5.2.1 Hero Asset Pipeline for 《青岚浮屿》 (Qinglan Floating Isles)
Generates sculpted, multi-material, smooth-shaded GLB hero assets:
  1. ayuan.glb             - Stylized 3-head protagonist A-Yuan with articulated joints & folding bamboo kite
  2. wind_pagoda.glb       - 3-tier Eastern Wind-Steward Pagoda with curved upturned flying eaves
  3. waterwheel_valve.glb  - Timber waterwheel (WheelRotor) + stone aqueduct + bronze wind valve (ValveHandle)
  4. cliff_pine.glb        - Gnarled Eastern cliff pine with layered stylized foliage cushions
  5. stone_lantern.glb     - Carved mossy wind-lantern pedestal with warm emissive core
  6. arch_bridge.glb       - Weathered mossy stone arched footbridge with balustrades
  7. wind_chime.glb        - Crescent bronze wind-chime collectible with tassel & filigree ring
"""

import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix, Euler

OUT_DIR = "/Users/xuhao/projects/qinglan-fuyu/public/assets/models"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb_to_linear(rgb):
    return tuple(((c / 12.92) if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4) for c in rgb)


def make_mat(name, color, roughness=0.65, metallic=0.0, emission=None, emission_strength=0.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*srgb_to_linear(color), 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = (*srgb_to_linear(emission), 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def set_smooth(obj):
    if obj.type == "MESH" and obj.data:
        for p in obj.data.polygons:
            p.use_smooth = True


def add_bevel(obj, width=0.02, segments=2):
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(32)


def create_empty(name, loc=(0, 0, 0), parent=None):
    empty = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(empty)
    empty.location = loc
    if parent:
        empty.parent = parent
    return empty


def create_mesh_obj(name, bm, mat=None, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), parent=None, smooth=True):
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    obj.scale = scale
    if mat:
        obj.data.materials.append(mat)
    if smooth:
        set_smooth(obj)
    if parent:
        obj.parent = parent
    return obj


def make_lathe_bm(profile, segments=20):
    """profile: list of (radius, z) tuples"""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        ring = []
        for i in range(segments):
            ang = 2.0 * math.pi * i / segments
            v = bm.verts.new((r * math.cos(ang), r * math.sin(ang), z))
            ring.append(v)
        rings.append(ring)
    for j in range(len(rings) - 1):
        r0 = rings[j]
        r1 = rings[j + 1]
        for i in range(segments):
            ni = (i + 1) % segments
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
    # Cap bottom & top if radius > 0.001
    if profile[0][0] > 0.001:
        bm.faces.new(list(reversed(rings[0])))
    if profile[-1][0] > 0.001:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def make_box_bm(sx, sy, sz, center=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x = v.co.x * sx + center[0]
        v.co.y = v.co.y * sy + center[1]
        v.co.z = v.co.z * sz + center[2]
    return bm


def make_sphere_bm(r, segs=18, rings=12, scale=(1, 1, 1), center=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=r)
    for v in bm.verts:
        v.co.x = v.co.x * scale[0] + center[0]
        v.co.y = v.co.y * scale[1] + center[1]
        v.co.z = v.co.z * scale[2] + center[2]
    return bm


def make_cyl_bm(r1, r2, h, segs=16, center=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h)
    for v in bm.verts:
        v.co.x += center[0]
        v.co.y += center[1]
        v.co.z += center[2]
    return bm


def join_objects(objs, name):
    """Joins a list of mesh objects into a single multi-material mesh to minimize WebGL draw calls."""
    if not objs:
        return None
    if len(objs) == 1:
        objs[0].name = name
        return objs[0]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    return joined


def join_children_under(parent_obj, name):
    meshes = [c for c in parent_obj.children if c.type == "MESH"]
    if len(meshes) <= 1:
        return
    joined = join_objects(meshes, name)
    joined.parent = parent_obj


def export_glb(filename):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
    )
    size_kb = os.path.getsize(path) / 1024.0
    print(f"[GLB] Exported {filename} ({size_kb:.1f} KB)")


# ==============================================================================
# 1. AYUAN (阿鸢) - Stylized 3-head Wind-Keeper with articulated nodes & bamboo kite
# Note: Blender is Z-up; glTF exporter converts +Z -> +Y, -Y -> +Z (forward = -Y in Blender -> +Z in Three.js)
# Let's build character facing -Y in Blender so after export +Z is forward (or +Y -> -Z).
# In Three.js glTF export: Blender (x, y, z) -> Three (x, z, -y).
# So Blender -Y becomes Three +Z (forward)!
# ==============================================================================
def build_ayuan():
    clear_scene()
    m_tunic = make_mat("TunicIndigo", (0.11, 0.21, 0.33), roughness=0.72)
    m_robe_trim = make_mat("TrimVermilion", (0.82, 0.22, 0.14), roughness=0.58)
    m_sash = make_mat("SashJade", (0.14, 0.56, 0.50), roughness=0.62)
    m_skin = make_mat("SkinWarm", (0.89, 0.72, 0.59), roughness=0.55)
    m_hair = make_mat("HairInk", (0.09, 0.11, 0.15), roughness=0.50)
    m_hat = make_mat("BambooHat", (0.76, 0.62, 0.36), roughness=0.74)
    m_hat_rim = make_mat("HatRimDark", (0.28, 0.19, 0.12), roughness=0.68)
    m_boot = make_mat("BootLeather", (0.24, 0.16, 0.11), roughness=0.65)
    m_bamboo = make_mat("KiteBamboo", (0.64, 0.48, 0.24), roughness=0.55)
    m_parchment = make_mat("KiteParchment", (0.91, 0.85, 0.70), roughness=0.62)
    m_gold = make_mat("BronzeClasp", (0.82, 0.62, 0.25), roughness=0.35, metallic=0.65)

    root = create_empty("AYuanRoot", (0, 0, 0))
    hips = create_empty("Hips", (0, 0, 0.64), parent=root)

    # Lower tunic flared skirt
    skirt_bm = make_lathe_bm([
        (0.28, -0.26), (0.25, -0.14), (0.21, -0.02), (0.18, 0.08)
    ], segments=20)
    create_mesh_obj("TunicSkirt", skirt_bm, m_tunic, parent=hips)

    # Vermilion hem trim
    hem_bm = make_lathe_bm([(0.292, -0.27), (0.285, -0.225)], segments=20)
    create_mesh_obj("TunicHem", hem_bm, m_robe_trim, parent=hips)

    # Torso
    torso = create_empty("Torso", (0, 0, 0.06), parent=hips)
    chest_bm = make_lathe_bm([
        (0.185, 0.0), (0.19, 0.12), (0.215, 0.28), (0.20, 0.42), (0.13, 0.48)
    ], segments=20)
    create_mesh_obj("Chest", chest_bm, m_tunic, parent=torso)

    # Jade waist sash + bronze wind clasp
    sash_bm = make_lathe_bm([(0.202, -0.03), (0.205, 0.07)], segments=20)
    create_mesh_obj("WaistSash", sash_bm, m_sash, parent=torso)
    clasp_bm = make_cyl_bm(0.055, 0.055, 0.03, segs=16)
    create_mesh_obj("SashClasp", clasp_bm, m_gold, loc=(0, -0.205, 0.02), rot=(math.pi / 2, 0, 0), parent=torso)

    # Collar / Scarf Mantle (vermilion shoulder wrap)
    mantle_bm = make_lathe_bm([
        (0.255, 0.34), (0.245, 0.41), (0.195, 0.48), (0.145, 0.51)
    ], segments=20)
    create_mesh_obj("ScarfMantle", mantle_bm, m_robe_trim, parent=torso)

    # Anchor for real-time Verlet scarf in Three.js
    create_empty("ScarfAnchor", (0, 0.16, 0.44), parent=torso)

    # Head + stylized face + hair + bamboo conical wind hat (斗笠)
    head = create_empty("Head", (0, 0, 0.50), parent=torso)
    head_bm = make_sphere_bm(0.19, segs=22, rings=16, scale=(0.98, 0.94, 1.03), center=(0, 0, 0.16))
    create_mesh_obj("HeadMesh", head_bm, m_skin, parent=head)

    # Stylized hair cap & bangs
    hair_bm = make_sphere_bm(0.202, segs=20, rings=14, scale=(1.01, 1.02, 0.92), center=(0, 0.025, 0.21))
    create_mesh_obj("HairCap", hair_bm, m_hair, parent=head)
    # Eyes (clean dark stylized ovals facing -Y)
    for side in (-1, 1):
        eye_bm = make_sphere_bm(0.024, segs=12, rings=8, scale=(0.9, 0.5, 1.25))
        create_mesh_obj(f"Eye_{'L' if side < 0 else 'R'}", eye_bm, m_hair, loc=(side * 0.068, -0.17, 0.155), parent=head)

    # Woven conical bamboo hat tilted slightly jauntily back
    hat = create_empty("BambooHat", (0, 0.02, 0.31), parent=head)
    hat.rotation_euler = (math.radians(-10), 0, 0)
    hat_bm = make_lathe_bm([
        (0.46, -0.05), (0.34, 0.02), (0.20, 0.11), (0.09, 0.19), (0.02, 0.23)
    ], segments=28)
    create_mesh_obj("HatCone", hat_bm, m_hat, parent=hat)
    rim_bm = make_lathe_bm([(0.475, -0.056), (0.452, -0.044)], segments=28)
    create_mesh_obj("HatRim", rim_bm, m_hat_rim, parent=hat)
    knot_bm = make_sphere_bm(0.036, segs=12, rings=8)
    create_mesh_obj("HatTopKnot", knot_bm, m_robe_trim, loc=(0, 0, 0.23), parent=hat)

    # Articulated Arms (Left & Right)
    for side, sname in ((-1, "L"), (1, "R")):
        arm = create_empty(f"Arm{sname}", (side * 0.24, 0, 0.42), parent=torso)
        sleeve_bm = make_cyl_bm(0.072, 0.056, 0.32, segs=14, center=(0, 0, -0.16))
        create_mesh_obj(f"Sleeve{sname}", sleeve_bm, m_tunic, parent=arm)
        cuff_bm = make_cyl_bm(0.076, 0.074, 0.05, segs=14, center=(0, 0, -0.31))
        create_mesh_obj(f"Cuff{sname}", cuff_bm, m_robe_trim, parent=arm)
        hand_bm = make_sphere_bm(0.052, segs=12, rings=10, center=(0, 0, -0.36))
        create_mesh_obj(f"Hand{sname}", hand_bm, m_skin, parent=arm)

    # Articulated Legs (Left & Right)
    for side, sname in ((-1, "L"), (1, "R")):
        leg = create_empty(f"Leg{sname}", (side * 0.105, 0, -0.12), parent=hips)
        thigh_bm = make_cyl_bm(0.062, 0.072, 0.30, segs=14, center=(0, 0, -0.15))
        create_mesh_obj(f"LegMesh{sname}", thigh_bm, m_hair, parent=leg)
        boot_bm = make_cyl_bm(0.068, 0.060, 0.22, segs=14, center=(0, 0, -0.39))
        create_mesh_obj(f"Boot{sname}", boot_bm, m_boot, parent=leg)
        foot_bm = make_sphere_bm(0.072, segs=14, rings=10, scale=(0.9, 1.35, 0.65), center=(0, -0.04, -0.49))
        create_mesh_obj(f"Foot{sname}", foot_bm, m_boot, parent=leg)

    # Foldable Bamboo Swallow Kite (竹鸢) mounted on back (+Y in Blender)
    kite_pack = create_empty("KitePack", (0, 0.22, 0.36), parent=torso)
    spine_bm = make_cyl_bm(0.022, 0.018, 0.85, segs=10)
    create_mesh_obj("KiteSpine", spine_bm, m_bamboo, rot=(math.radians(8), 0, 0), parent=kite_pack)
    hub_bm = make_sphere_bm(0.055, segs=12, rings=8)
    create_mesh_obj("KiteHub", hub_bm, m_gold, parent=kite_pack)

    # Two articulated swallow kite wings (KiteWingL, KiteWingR)
    for side, sname in ((-1, "L"), (1, "R")):
        wing = create_empty(f"KiteWing{sname}", (side * 0.04, 0.02, 0.06), parent=kite_pack)
        # Sculpted swept swallow-wing parchment polygon extruded slightly
        bm = bmesh.new()
        pts = [
            Vector((0.0, 0.0, 0.16)),
            Vector((side * 0.55, 0.03, 0.24)),
            Vector((side * 1.18, 0.08, 0.14)),
            Vector((side * 1.36, 0.12, -0.08)),
            Vector((side * 0.92, 0.06, -0.22)),
            Vector((side * 0.35, 0.02, -0.18)),
            Vector((0.0, 0.0, -0.24)),
        ]
        top_v = [bm.verts.new(p) for p in pts]
        bot_v = [bm.verts.new(p + Vector((0, 0.022, 0))) for p in pts]
        bm.faces.new(top_v if side > 0 else list(reversed(top_v)))
        bm.faces.new(list(reversed(bot_v)) if side > 0 else bot_v)
        for i in range(len(pts)):
            ni = (i + 1) % len(pts)
            bm.faces.new((top_v[i], top_v[ni], bot_v[ni], bot_v[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        create_mesh_obj(f"WingSail{sname}", bm, m_parchment, parent=wing, smooth=False)

        # Bamboo leading-edge spar
        spar_bm = make_cyl_bm(0.016, 0.010, 1.38, segs=8, center=(0, 0, 0))
        create_mesh_obj(
            f"WingSpar{sname}", spar_bm, m_bamboo,
            loc=(side * 0.68, 0.05, 0.11),
            rot=(0, side * math.radians(82), side * math.radians(-5)),
            parent=wing,
        )
        # Vermilion painted swallow-mark near wingtip
        mark_bm = make_box_bm(0.32, 0.028, 0.12, center=(side * 0.95, 0.07, 0.02))
        create_mesh_obj(f"WingMark{sname}", mark_bm, m_robe_trim, parent=wing, smooth=False)

    # Swallow tail ribbons
    for side, sname in ((-1, "L"), (1, "R")):
        tail_bm = make_box_bm(0.07, 0.018, 0.42, center=(side * 0.14, 0.03, -0.34))
        create_mesh_obj(f"KiteTail{sname}", tail_bm, m_robe_trim, rot=(0, side * math.radians(-16), 0), parent=kite_pack, smooth=False)

    export_glb("ayuan.glb")


# ==============================================================================
# 2. WIND PAGODA (司风古塔) - 3-Tier Iconic Eastern Landmark with Flying Eaves
# ==============================================================================
def make_pagoda_roof_bm(r_inner, r_outer, h, sides=8, flare=0.22):
    bm = bmesh.new()
    # 4 vertical profile rings for sweeping concave curved Eastern eaves
    levels = [
        (r_outer * 1.04, -0.18, flare * 1.5),
        (r_outer * 0.88, h * 0.12, flare * 0.55),
        (r_outer * 0.58, h * 0.52, flare * 0.15),
        (r_inner, h, 0.0),
    ]
    rings = []
    for r, z, corner_lift in levels:
        ring = []
        for i in range(sides * 2):
            ang = 2.0 * math.pi * i / (sides * 2)
            is_corner = (i % 2 == 0)
            rad = r * (1.08 if is_corner else 0.96)
            zz = z + (corner_lift if is_corner else 0.0)
            ring.append(bm.verts.new((rad * math.cos(ang), rad * math.sin(ang), zz)))
        rings.append(ring)

    # Outer upper roof surface
    for j in range(len(rings) - 1):
        for i in range(sides * 2):
            ni = (i + 1) % (sides * 2)
            bm.faces.new((rings[j][i], rings[j][ni], rings[j + 1][ni], rings[j + 1][i]))

    # Underside eave lip (gives solid volume from below!)
    under_ring = []
    for v in rings[0]:
        under_ring.append(bm.verts.new((v.co.x * 0.82, v.co.y * 0.82, v.co.z - 0.28)))
    for i in range(sides * 2):
        ni = (i + 1) % (sides * 2)
        bm.faces.new((rings[0][ni], rings[0][i], under_ring[i], under_ring[ni]))

    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def build_wind_pagoda():
    clear_scene()
    m_stone = make_mat("PagodaStone", (0.44, 0.49, 0.51), roughness=0.86)
    m_stone_dark = make_mat("PagodaStoneDark", (0.26, 0.32, 0.38), roughness=0.90)
    m_tile = make_mat("TealGlazedTile", (0.14, 0.34, 0.39), roughness=0.45, metallic=0.14)
    m_pillar = make_mat("LacquerRed", (0.64, 0.20, 0.14), roughness=0.52)
    m_wall = make_mat("PlasterCream", (0.76, 0.72, 0.63), roughness=0.82)
    m_bronze = make_mat("PagodaBronze", (0.78, 0.58, 0.22), roughness=0.35, metallic=0.72)
    m_glow = make_mat("LanternWarm", (0.95, 0.72, 0.30), roughness=0.35, emission=(0.98, 0.68, 0.22), emission_strength=1.55)

    root = create_empty("WindPagodaRoot", (0, 0, 0))

    # Tiered Octagonal Stone Plinth
    plinth1 = make_cyl_bm(7.8, 7.2, 2.2, segs=8, center=(0, 0, 1.1))
    create_mesh_obj("PlinthBase", plinth1, m_stone_dark, parent=root, smooth=False)
    plinth2 = make_cyl_bm(6.4, 6.1, 1.4, segs=8, center=(0, 0, 2.9))
    create_mesh_obj("PlinthUpper", plinth2, m_stone, parent=root, smooth=False)

    # Entrance stone stairs facing -Y (Three.js +Z)
    for s in range(6):
        step_bm = make_box_bm(3.6, 0.65, 0.52, center=(0, -6.2 - s * 0.48, 3.35 - s * 0.52))
        create_mesh_obj(f"Stair_{s}", step_bm, m_stone, parent=root, smooth=False)

    # 3 Pagoda Tiers
    tiers = [
        (3.6, 4.6, 4.2, 6.8, 2.7),
        (9.5, 3.6, 3.6, 5.5, 2.3),
        (14.5, 2.6, 3.2, 4.4, 2.2),
    ]
    for idx, (z0, wall_r, wall_h, roof_r, roof_h) in enumerate(tiers):
        # Inner cream wall core
        core_bm = make_cyl_bm(wall_r, wall_r * 0.96, wall_h, segs=8, center=(0, 0, z0 + wall_h * 0.5))
        create_mesh_obj(f"TierCore_{idx}", core_bm, m_wall, parent=root, smooth=False)

        # 8 Vermilion Pillars around each tier
        for p in range(8):
            ang = 2.0 * math.pi * p / 8.0 + math.pi / 8.0
            px = (wall_r + 0.35) * math.cos(ang)
            py = (wall_r + 0.35) * math.sin(ang)
            pil_bm = make_cyl_bm(0.20, 0.18, wall_h, segs=10, center=(px, py, z0 + wall_h * 0.5))
            create_mesh_obj(f"Pillar_{idx}_{p}", pil_bm, m_pillar, parent=root)

        # Warm glowing window lattice strips on 4 cardinal faces
        for w in range(4):
            ang = w * math.pi / 2.0
            wx = (wall_r * 0.99) * math.cos(ang)
            wy = (wall_r * 0.99) * math.sin(ang)
            win_bm = make_box_bm(1.15 - idx * 0.22, 0.14, 1.5 - idx * 0.25)
            create_mesh_obj(f"Window_{idx}_{w}", win_bm, m_glow, loc=(wx, wy, z0 + wall_h * 0.52), rot=(0, 0, ang + math.pi / 2), parent=root, smooth=False)

        # Sweeping Upturned Flying Eaves Roof
        roof_bm = make_pagoda_roof_bm(wall_r * 0.45 if idx < 2 else 0.45, roof_r, roof_h, sides=8, flare=0.65 - idx * 0.1)
        create_mesh_obj(f"Roof_{idx}", roof_bm, m_tile, loc=(0, 0, z0 + wall_h - 0.1), parent=root, smooth=False)

        # Hanging corner bronze wind-bells
        for b in range(8):
            ang = 2.0 * math.pi * b / 8.0
            bx = (roof_r * 1.03) * math.cos(ang)
            by = (roof_r * 1.03) * math.sin(ang)
            bell_bm = make_cyl_bm(0.16, 0.08, 0.35, segs=8, center=(bx, by, z0 + wall_h - 0.35))
            create_mesh_obj(f"EaveBell_{idx}_{b}", bell_bm, m_bronze, parent=root)

    # Tall Bronze Wind Spire Finial (刹顶) + 3 sacred rings
    spire_z = 19.6
    spire_bm = make_cyl_bm(0.32, 0.06, 5.4, segs=12, center=(0, 0, spire_z + 2.7))
    create_mesh_obj("WindSpire", spire_bm, m_bronze, parent=root)
    for r_idx, rz in enumerate((1.2, 2.2, 3.2)):
        ring_bm = make_lathe_bm([
            (0.95 - r_idx * 0.18, rz - 0.08),
            (1.12 - r_idx * 0.18, rz),
            (0.95 - r_idx * 0.18, rz + 0.08),
        ], segments=20)
        create_mesh_obj(f"SpireRing_{r_idx}", ring_bm, m_bronze, loc=(0, 0, spire_z), parent=root)

    # Top resonant Wind-Orb (glowing jade-gold)
    m_jade_orb = make_mat("SpireJadeOrb", (0.18, 0.90, 0.78), roughness=0.2, emission=(0.18, 0.92, 0.80), emission_strength=2.5)
    orb_bm = make_sphere_bm(0.45, segs=16, rings=12, center=(0, 0, spire_z + 5.6))
    create_mesh_obj("SpireOrb", orb_bm, m_jade_orb, parent=root)

    join_children_under(root, "WindPagodaMesh")
    export_glb("wind_pagoda.glb")


# ==============================================================================
# 3. WATERWHEEL & WIND VALVE (水车与铜风阀)
# ==============================================================================
def build_waterwheel_valve():
    clear_scene()
    m_timber = make_mat("AgedCedar", (0.48, 0.31, 0.18), roughness=0.78)
    m_timber_dark = make_mat("DarkBeam", (0.31, 0.19, 0.11), roughness=0.82)
    m_stone = make_mat("AqueductStone", (0.48, 0.54, 0.56), roughness=0.86)
    m_moss = make_mat("MossStone", (0.28, 0.48, 0.34), roughness=0.88)
    m_bronze = make_mat("ValveBronze", (0.78, 0.58, 0.25), roughness=0.34, metallic=0.75)
    m_jade_rune = make_mat("WindValveRune", (0.14, 0.86, 0.78), roughness=0.25, emission=(0.14, 0.90, 0.80), emission_strength=2.2)

    root = create_empty("WaterwheelValveRoot", (0, 0, 0))

    # Stone support piers for waterwheel
    for sx in (-1.05, 1.05):
        pier_bm = make_box_bm(0.65, 2.6, 3.8, center=(sx, 0, 1.9))
        create_mesh_obj(f"WheelPier_{sx}", pier_bm, m_stone, parent=root, smooth=False)
        cap_bm = make_box_bm(0.85, 2.8, 0.35, center=(sx, 0, 3.85))
        create_mesh_obj(f"WheelPierCap_{sx}", cap_bm, m_moss, parent=root, smooth=False)

    # Rotating Waterwheel Node (rotates around X axis in Blender & Three.js)
    rotor = create_empty("WheelRotor", (0, 0, 3.4), parent=root)
    axle_bm = make_cyl_bm(0.32, 0.32, 3.0, segs=16)
    create_mesh_obj("Axle", axle_bm, m_bronze, rot=(0, math.pi / 2, 0), parent=rotor)

    # Twin timber wheel rims + 12 spokes + 12 wooden paddles
    num_spokes = 12
    wheel_r = 3.1
    for rx in (-0.52, 0.52):
        # Segmented octagonal/16-gon timber rim
        for i in range(16):
            a0 = 2.0 * math.pi * i / 16.0
            a1 = 2.0 * math.pi * (i + 1) / 16.0
            am = 0.5 * (a0 + a1)
            seg_len = 2.0 * wheel_r * math.sin(math.pi / 16.0) + 0.08
            rim_bm = make_box_bm(0.20, seg_len, 0.34)
            create_mesh_obj(
                f"Rim_{rx}_{i}", rim_bm, m_timber,
                loc=(rx, wheel_r * math.cos(am), wheel_r * math.sin(am)),
                rot=(am + math.pi / 2, 0, 0),
                parent=rotor, smooth=False,
            )

    for i in range(num_spokes):
        ang = 2.0 * math.pi * i / num_spokes
        # Radial spoke beam
        for rx in (-0.42, 0.42):
            sp_bm = make_box_bm(0.14, wheel_r * 1.96, 0.16)
            create_mesh_obj(f"Spoke_{rx}_{i}", sp_bm, m_timber_dark, loc=(rx, 0, 0), rot=(ang, 0, 0), parent=rotor, smooth=False)
        # Wide wooden water paddle bucket
        pad_bm = make_box_bm(1.18, 0.14, 0.68)
        create_mesh_obj(
            f"Paddle_{i}", pad_bm, m_timber,
            loc=(0, (wheel_r + 0.28) * math.cos(ang), (wheel_r + 0.28) * math.sin(ang)),
            rot=(ang + math.radians(15), 0, 0),
            parent=rotor, smooth=False,
        )

    # Stone Sluice Aqueduct Channel extending past the waterfall cliff (+Y in Blender -> -Z in Three.js)
    sluice_floor = make_box_bm(2.5, 17.5, 0.65, center=(0, 8.2, 0.28))
    create_mesh_obj("AqueductFloor", sluice_floor, m_stone, parent=root, smooth=False)
    for sx in (-1.25, 1.25):
        wall_bm = make_box_bm(0.46, 17.5, 1.35, center=(sx, 8.2, 0.85))
        create_mesh_obj(f"AqueductWall_{sx}", wall_bm, m_stone, parent=root, smooth=False)

    # Bronze Wind Valve Pedestal (offset to +X so player stands on open terrace to turn it)
    valve_ped = create_empty("ValvePedestal", (4.6, -1.2, 0), parent=root)
    ped_bm = make_cyl_bm(1.15, 0.88, 1.15, segs=8, center=(0, 0, 0.58))
    create_mesh_obj("PedestalStone", ped_bm, m_stone, parent=valve_ped, smooth=False)
    rune_ring_bm = make_lathe_bm([(0.98, 1.12), (1.06, 1.18), (0.94, 1.22)], segments=20)
    create_mesh_obj("ValveRuneRing", rune_ring_bm, m_jade_rune, parent=valve_ped)

    # Interactive rotating Bronze Steering Wheel (ValveHandle)
    handle = create_empty("ValveHandle", (0, 0, 1.48), parent=valve_ped)
    hub_bm = make_cyl_bm(0.24, 0.24, 0.45, segs=12, center=(0, 0, -0.10))
    create_mesh_obj("ValveHub", hub_bm, m_bronze, parent=handle)
    wheel_ring = make_lathe_bm([(0.62, -0.06), (0.74, 0.0), (0.62, 0.06), (0.54, 0.0)], segments=24)
    create_mesh_obj("ValveWheelRing", wheel_ring, m_bronze, parent=handle)
    for i in range(6):
        ang = 2.0 * math.pi * i / 6.0
        sp_bm = make_cyl_bm(0.055, 0.045, 0.92, segs=8)
        create_mesh_obj(
            f"ValveSpoke_{i}", sp_bm, m_bronze,
            loc=(0.45 * math.cos(ang), 0.45 * math.sin(ang), 0),
            rot=(0, math.pi / 2, ang),
            parent=handle,
        )
    orb_bm = make_sphere_bm(0.18, segs=14, rings=10, center=(0, 0, 0.16))
    create_mesh_obj("ValveCoreOrb", orb_bm, m_jade_rune, parent=handle)

    join_children_under(root, "WaterwheelStaticMesh")
    join_children_under(rotor, "WheelRotorMesh")
    join_children_under(valve_ped, "ValvePedestalMesh")
    join_children_under(handle, "ValveHandleMesh")
    export_glb("waterwheel_valve.glb")


# ==============================================================================
# 4. CLIFF PINE (云崖迎客松) - Gnarled Trunk + Stylized Cloud-Pad Foliage
# ==============================================================================
def build_cliff_pine():
    clear_scene()
    m_bark = make_mat("PineBark", (0.33, 0.23, 0.17), roughness=0.86)
    m_fol_deep = make_mat("PineDeep", (0.10, 0.34, 0.25), roughness=0.72)
    m_fol_mid = make_mat("PineMid", (0.18, 0.48, 0.32), roughness=0.68)
    m_fol_tip = make_mat("PineSunlit", (0.34, 0.64, 0.35), roughness=0.64)

    root = create_empty("CliffPineRoot", (0, 0, 0))

    # Gnarled S-curved segmented trunk
    trunk_pts = [
        (0.0, 0.0, 0.0, 0.42),
        (0.25, -0.1, 1.2, 0.35),
        (0.75, -0.25, 2.5, 0.28),
        (1.15, -0.15, 3.8, 0.22),
        (0.85, 0.15, 5.1, 0.15),
        (0.45, 0.2, 6.2, 0.09),
    ]
    bm = bmesh.new()
    rings = []
    segs = 10
    for x, y, z, r in trunk_pts:
        ring = []
        for i in range(segs):
            a = 2.0 * math.pi * i / segs
            ring.append(bm.verts.new((x + r * math.cos(a), y + r * math.sin(a), z)))
        rings.append(ring)
    for j in range(len(rings) - 1):
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((rings[j][i], rings[j][ni], rings[j + 1][ni], rings[j + 1][i]))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    create_mesh_obj("PineTrunk", bm, m_bark, parent=root)

    # Sweeping branches + layered cloud-cushion foliage pads
    pads = [
        ((1.85, -0.65, 3.2), (1.75, 1.35, 0.55), m_fol_deep),
        ((2.25, -0.45, 3.65), (1.45, 1.15, 0.48), m_fol_mid),
        ((-0.55, 0.55, 4.15), (1.65, 1.35, 0.52), m_fol_deep),
        ((-0.80, 0.60, 4.55), (1.30, 1.05, 0.44), m_fol_mid),
        ((1.25, 0.55, 5.15), (1.55, 1.25, 0.50), m_fol_mid),
        ((0.40, 0.10, 6.25), (1.95, 1.65, 0.62), m_fol_mid),
        ((0.55, 0.05, 6.72), (1.45, 1.20, 0.48), m_fol_tip),
    ]
    for idx, (pos, sc, mat) in enumerate(pads):
        # Connect branch stub
        br_mid = (pos[0] * 0.55, pos[1] * 0.55, pos[2] - 0.35)
        br_bm = make_cyl_bm(0.11, 0.06, 1.4, segs=8)
        ang_z = math.atan2(pos[1], pos[0])
        create_mesh_obj(f"Branch_{idx}", br_bm, m_bark, loc=br_mid, rot=(0, math.radians(65), ang_z), parent=root)

        # Organic flattened foliage cushion with gentle ruffled vertex displacement
        fbm = bmesh.new()
        bmesh.ops.create_icosphere(fbm, subdivisions=2, radius=1.0)
        for v in fbm.verts:
            ruffle = 1.0 + 0.14 * math.sin(v.co.x * 4.5 + idx) * math.cos(v.co.y * 4.5)
            v.co.x *= sc[0] * ruffle
            v.co.y *= sc[1] * ruffle
            v.co.z *= sc[2] * (1.15 if v.co.z > 0 else 0.65)
        create_mesh_obj(f"FoliagePad_{idx}", fbm, mat, loc=pos, parent=root)

    join_children_under(root, "CliffPineMesh")
    export_glb("cliff_pine.glb")


# ==============================================================================
# 5. STONE LANTERN (风灯石柱)
# ==============================================================================
def build_stone_lantern():
    clear_scene()
    m_stone = make_mat("LanternStone", (0.47, 0.53, 0.55), roughness=0.84)
    m_moss = make_mat("LanternMoss", (0.28, 0.49, 0.34), roughness=0.88)
    m_core = make_mat("LanternFlame", (0.98, 0.74, 0.30), roughness=0.30, emission=(0.98, 0.70, 0.24), emission_strength=1.65)

    root = create_empty("StoneLanternRoot", (0, 0, 0))
    base_bm = make_cyl_bm(0.68, 0.56, 0.42, segs=6, center=(0, 0, 0.21))
    create_mesh_obj("LanternBase", base_bm, m_stone, parent=root, smooth=False)
    shaft_bm = make_cyl_bm(0.24, 0.20, 1.45, segs=6, center=(0, 0, 1.14))
    create_mesh_obj("LanternShaft", shaft_bm, m_stone, parent=root, smooth=False)
    plat_bm = make_cyl_bm(0.48, 0.55, 0.24, segs=6, center=(0, 0, 1.98))
    create_mesh_obj("LanternPlatform", plat_bm, m_moss, parent=root, smooth=False)

    # Emissive lantern chamber + 4 corner stone mullions
    core_bm = make_cyl_bm(0.24, 0.24, 0.56, segs=8, center=(0, 0, 2.38))
    create_mesh_obj("LanternCore", core_bm, m_core, parent=root)
    for i in range(4):
        ang = i * math.pi / 2.0 + math.pi / 4.0
        post_bm = make_box_bm(0.10, 0.10, 0.62, center=(0.34 * math.cos(ang), 0.34 * math.sin(ang), 2.38))
        create_mesh_obj(f"LanternPost_{i}", post_bm, m_stone, parent=root, smooth=False)

    # Curved pyramidal roof cap + lotus finial
    cap_bm = make_pagoda_roof_bm(0.12, 0.78, 0.58, sides=6, flare=0.12)
    create_mesh_obj("LanternCap", cap_bm, m_moss, loc=(0, 0, 2.72), parent=root, smooth=False)
    fin_bm = make_sphere_bm(0.14, segs=10, rings=8, center=(0, 0, 3.38))
    create_mesh_obj("LanternFinial", fin_bm, m_stone, parent=root)

    join_children_under(root, "StoneLanternMesh")
    export_glb("stone_lantern.glb")


# ==============================================================================
# 6. ARCH BRIDGE (青石拱桥)
# ==============================================================================
def build_arch_bridge():
    clear_scene()
    m_stone = make_mat("BridgeStone", (0.52, 0.56, 0.58), roughness=0.84)
    m_rail = make_mat("BridgeRail", (0.40, 0.45, 0.48), roughness=0.86)
    m_moss = make_mat("BridgeMoss", (0.29, 0.49, 0.35), roughness=0.88)

    root = create_empty("ArchBridgeRoot", (0, 0, 0))
    span = 11.0
    width = 3.2
    arch_h = 1.65
    segs = 14

    # Curved stepped deck stones along Y (Three.js Z)
    for i in range(segs):
        t = (i + 0.5) / segs
        y = (t - 0.5) * span
        z = arch_h * math.sin(t * math.pi)
        slope = math.atan2(arch_h * math.pi * math.cos(t * math.pi) / span, 1.0)
        slab_bm = make_box_bm(width, span / segs + 0.14, 0.55)
        create_mesh_obj(f"BridgeDeck_{i}", slab_bm, m_stone if i % 3 != 0 else m_moss, loc=(0, y, z), rot=(slope, 0, 0), parent=root, smooth=False)

        # Low stone side curbs + periodic balustrade posts
        for sx in (-width * 0.48, width * 0.48):
            curb_bm = make_box_bm(0.28, span / segs + 0.12, 0.52)
            create_mesh_obj(f"Curb_{i}_{sx}", curb_bm, m_rail, loc=(sx, y, z + 0.42), rot=(slope, 0, 0), parent=root, smooth=False)
            if i % 3 == 1 or i == 0 or i == segs - 1:
                post_bm = make_box_bm(0.32, 0.32, 0.92)
                create_mesh_obj(f"Bollard_{i}_{sx}", post_bm, m_stone, loc=(sx, y, z + 0.72), parent=root, smooth=False)

    join_children_under(root, "ArchBridgeMesh")
    export_glb("arch_bridge.glb")


# ==============================================================================
# 7. WIND CHIME COLLECTIBLE (风鸣片)
# ==============================================================================
def build_wind_chime():
    clear_scene()
    m_gold = make_mat("ChimeGold", (0.88, 0.66, 0.22), roughness=0.30, metallic=0.75, emission=(0.88, 0.62, 0.18), emission_strength=0.45)
    m_jade = make_mat("ChimeJade", (0.14, 0.82, 0.74), roughness=0.25, emission=(0.14, 0.86, 0.76), emission_strength=1.55)
    m_tassel = make_mat("ChimeVermilion", (0.84, 0.22, 0.14), roughness=0.58)

    root = create_empty("WindChimeRoot", (0, 0, 0))
    # Outer filigree bronze halo ring
    ring_bm = make_lathe_bm([
        (0.46, -0.03), (0.52, 0.0), (0.46, 0.03), (0.42, 0.0)
    ], segments=24)
    create_mesh_obj("ChimeHalo", ring_bm, m_gold, rot=(math.pi / 2, 0, 0), parent=root)

    # Central glowing jade wind-crystal diamond
    gem_bm = make_lathe_bm([
        (0.01, -0.26), (0.18, 0.0), (0.01, 0.26)
    ], segments=6)
    create_mesh_obj("ChimeCore", gem_bm, m_jade, parent=root, smooth=False)

    # Vermilion silk tassel hanging beneath
    tassel_bm = make_cyl_bm(0.09, 0.03, 0.36, segs=10, center=(0, 0, -0.52))
    create_mesh_obj("ChimeTassel", tassel_bm, m_tassel, parent=root)

    join_children_under(root, "WindChimeMesh")
    export_glb("wind_chime.glb")


if __name__ == "__main__":
    print("=== Building Qinglan Floating Isles Hero GLBs (Blender 5.2.1) ===")
    build_ayuan()
    build_wind_pagoda()
    build_waterwheel_valve()
    build_cliff_pine()
    build_stone_lantern()
    build_arch_bridge()
    build_wind_chime()
    print("=== All 7 Hero GLBs exported successfully ===")
