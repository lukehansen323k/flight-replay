"""Generate a generic low-wing, two-seat, tricycle-gear light aircraft as a GLB.

glTF axes: +Z = nose (forward), +Y = up, +X = left wing. Units: metres.
Cesium maps glTF (x, y, z) to body (z, x, y): forward, left, up.
Origin sits near the CG; wheel contact patch is at y = -GEAR_H.
"""
import json, struct, math, sys
import numpy as np

GEAR_H = 1.05  # origin height above ground when sitting on wheels

meshes = []  # list of dicts: name, pos (N,3), idx (M,3), color (N,4), material


def add(name, pos, idx, color, material="paint"):
    pos = np.asarray(pos, np.float32)
    idx = np.asarray(idx, np.uint32)
    col = np.asarray(color, np.float32)
    if col.ndim == 1:
        col = np.tile(col, (len(pos), 1))
    meshes.append(dict(name=name, pos=pos, idx=idx, col=col, mat=material))


def normals(pos, idx):
    n = np.zeros_like(pos)
    a, b, c = pos[idx[:, 0]], pos[idx[:, 1]], pos[idx[:, 2]]
    fn = np.cross(b - a, c - a)
    for k in range(3):
        np.add.at(n, idx[:, k], fn)
    l = np.linalg.norm(n, axis=1, keepdims=True)
    l[l == 0] = 1
    return (n / l).astype(np.float32)


def loft(rings, cap_start=True, cap_end=True):
    """rings: list of (N,3) arrays with same N, ordered. Returns pos, idx."""
    R = len(rings)
    N = len(rings[0])
    pos = np.concatenate(rings)
    idx = []
    for r in range(R - 1):
        for i in range(N):
            a = r * N + i
            b = r * N + (i + 1) % N
            c = (r + 1) * N + (i + 1) % N
            d = (r + 1) * N + i
            idx += [(a, b, c), (a, c, d)]
    extra = []
    if cap_start:
        ci = len(pos) + len(extra)
        extra.append(rings[0].mean(axis=0))
        for i in range(N):
            idx.append((ci, (i + 1) % N, i))
    if cap_end:
        ci = len(pos) + len(extra)
        extra.append(rings[-1].mean(axis=0))
        base = (R - 1) * N
        for i in range(N):
            idx.append((ci, base + i, base + (i + 1) % N))
    if extra:
        pos = np.concatenate([pos, np.array(extra)])
    return pos, np.array(idx)


def flip(idx):
    return idx[:, [0, 2, 1]]


def ring(cx, cy, z, hw, hh, n=28, squircle=2.6, yshift_top=0.0):
    t = np.linspace(0, 2 * np.pi, n, endpoint=False)
    c, s = np.cos(t), np.sin(t)
    e = 2.0 / squircle
    x = cx + hw * np.sign(c) * np.abs(c) ** e
    y = cy + hh * np.sign(s) * np.abs(s) ** e
    return np.stack([x, y, np.full(n, z)], axis=1)


# ---------------------------------------------------------------- fuselage
# station: (z, half-width, half-height, centre-y)
stations = [
    (2.62, 0.12, 0.12, 0.10),
    (2.55, 0.30, 0.27, 0.06),
    (2.35, 0.42, 0.36, 0.04),
    (1.90, 0.50, 0.44, 0.02),
    (1.20, 0.54, 0.50, 0.02),
    (0.40, 0.54, 0.50, 0.02),
    (-0.40, 0.50, 0.45, 0.04),
    (-1.20, 0.38, 0.36, 0.08),
    (-2.00, 0.24, 0.26, 0.14),
    (-2.80, 0.12, 0.17, 0.20),
    (-3.20, 0.05, 0.12, 0.24),
]
rings = [ring(0, cy, z, hw, hh) for z, hw, hh, cy in stations]
pos, idx = loft(rings)
# colour: white top, dark grey belly, blue cheat-line stripe
col = np.zeros((len(pos), 4), np.float32)
for i, p in enumerate(pos):
    rel = p[1]
    col[i] = (0.93, 0.93, 0.95, 1)
    if rel < -0.18:
        col[i] = (0.32, 0.34, 0.38, 1)
    elif -0.06 < rel < 0.02:
        col[i] = (0.10, 0.30, 0.70, 1)
add("fuselage", pos, flip(idx), col)

# cowling front ring (dark inlet look)
inlet = [ring(0, 0.06, 2.63, 0.30, 0.26, squircle=2.2), ring(0, 0.06, 2.60, 0.26, 0.22, squircle=2.2)]
p2, i2 = loft(inlet, cap_start=False, cap_end=True)
add("inlet", p2, flip(i2), (0.08, 0.08, 0.09, 1))

# ---------------------------------------------------------------- spinner + prop
sp = []
for k, z in enumerate(np.linspace(2.60, 2.98, 7)):
    r = 0.17 * math.sqrt(max(0.0, 1 - ((z - 2.60) / 0.40) ** 2)) + 0.003
    sp.append(ring(0, 0.06, z, r, r, n=20, squircle=2))
p3, i3 = loft(sp, cap_start=True, cap_end=True)
add("spinner", p3, flip(i3), (0.85, 0.12, 0.12, 1))

def blade(angle):
    L, w, t = 0.92, 0.10, 0.02
    pts = []
    for s in np.linspace(0.08, L, 8):
        ww = w * (1.15 - 0.6 * (s / L))
        pts.append(np.array([[-ww / 2, s, 2.66 - t], [ww / 2, s, 2.66 - t], [ww / 2, s, 2.66 + t], [-ww / 2, s, 2.66 + t]]))
    p, i = loft(pts)
    ca, sa = math.cos(angle), math.sin(angle)
    rot = np.array([[ca, -sa, 0], [sa, ca, 0], [0, 0, 1]])
    p = p @ rot.T
    p[:, 1] += 0.06
    return p, flip(i)

for k, a in enumerate((0.35, 0.35 + math.pi)):
    p, i = blade(a)
    add(f"blade{k}", p, i, (0.12, 0.12, 0.13, 1))

# translucent prop disc
n = 48
t = np.linspace(0, 2 * np.pi, n, endpoint=False)
disc = np.concatenate([[[0, 0.06, 2.67]], np.stack([0.95 * np.cos(t), 0.06 + 0.95 * np.sin(t), np.full(n, 2.67)], 1)])
didx = [(0, 1 + i, 1 + (i + 1) % n) for i in range(n)]
didx2 = [(0, 1 + (i + 1) % n, 1 + i) for i in range(n)]
add("propdisc", disc, didx + didx2, (0.7, 0.7, 0.75, 0.18), material="glass")

# ---------------------------------------------------------------- canopy
can = []
for z in np.linspace(1.15, -0.95, 12):
    u = (z - 0.10) / 1.05
    f = math.sqrt(max(0.0, 1 - u * u))
    hw = 0.46 * f + 0.01
    hh = 0.40 * f + 0.005
    tt = np.linspace(0, np.pi, 16)
    pts = np.stack([hw * np.cos(tt), 0.42 + hh * np.sin(tt), np.full_like(tt, z)], 1)
    can.append(pts)
p4, i4 = loft(can, cap_start=False, cap_end=False)
add("canopy", p4, flip(i4), (0.25, 0.45, 0.65, 0.55), material="glass")

# ---------------------------------------------------------------- airfoil helper
def airfoil(chord, thick=0.15, camber=0.02, n=18):
    xs = (1 - np.cos(np.linspace(0, np.pi, n))) / 2
    yt = 5 * thick * (0.2969 * np.sqrt(xs) - 0.1260 * xs - 0.3516 * xs ** 2 + 0.2843 * xs ** 3 - 0.1036 * xs ** 4)
    yc = camber * 4 * xs * (1 - xs)
    upper = np.stack([xs, yc + yt], 1)
    lower = np.stack([xs, yc - yt], 1)[::-1][1:-1]
    prof = np.concatenate([upper, lower]) * chord  # x along chord (LE=0), y thickness
    return prof  # closed loop: LE->TE over top, back along bottom


def wing(span_half, chord_root, chord_tip, le_z_root, sweep, y0, dihedral_deg, thick, side, steps=10,
         top_col=(0.93, 0.93, 0.95, 1), bot_col=(0.62, 0.64, 0.68, 1), tip_col=None, root_x=0.0):
    rings = []
    cols = []
    dih = math.radians(dihedral_deg)
    for k, s in enumerate(np.linspace(0, 1, steps)):
        c = chord_root + (chord_tip - chord_root) * s
        prof = airfoil(c, thick)
        if s > 0.92:  # rounded tip
            f = (1 - s) / 0.08
            prof = prof * np.array([1, 0.35 + 0.65 * f])
        x = root_x + s * span_half
        lez = le_z_root - sweep * s
        y = y0 + x * math.tan(dih)
        pts = np.stack([np.full(len(prof), x * side), y + prof[:, 1], lez - prof[:, 0]], 1)
        rings.append(pts)
        for j, p in enumerate(prof):
            if tip_col is not None and s > 0.9:
                cols.append(tip_col)
            else:
                cols.append(top_col if p[1] >= 0 else bot_col)
    pos, idx = loft(rings)
    cols += [bot_col, tip_col or bot_col]
    if side > 0:
        idx = flip(idx)
    return pos, idx, np.array(cols, np.float32)

# main wing: low wing, constant chord, slight dihedral
for side, name, tipc in ((1, "wingL", (0.85, 0.12, 0.12, 1)), (-1, "wingR", (0.85, 0.12, 0.12, 1))):
    p, i, c = wing(3.85, 1.37, 1.30, 1.05, 0.03, -0.40, 3.5, 0.15, side, steps=14, tip_col=tipc, root_x=0.0)
    add(name, p, i, c)

# horizontal stabiliser
for side, name in ((1, "hstabL"), (-1, "hstabR")):
    p, i, c = wing(1.30, 0.80, 0.62, -2.30, 0.12, 0.18, 0.0, 0.10, side, steps=8)
    add(name, p, i, c)

# vertical fin + rudder (built as a wing rotated to vertical)
prof_rings = []
cols = []
for s in np.linspace(0, 1, 8):
    c = 1.05 + (0.55 - 1.05) * s
    prof = airfoil(c, 0.10, camber=0.0)
    if s > 0.9:
        prof = prof * np.array([1, 0.4 + 0.6 * (1 - s) / 0.1])
    h = s * 1.05
    lez = -2.05 - 0.55 * s
    pts = np.stack([prof[:, 1], 0.28 + h + 0 * prof[:, 0], lez - prof[:, 0]], 1)
    prof_rings.append(pts)
    for p in prof:
        cols.append((0.85, 0.12, 0.12, 1) if s > 0.55 else (0.93, 0.93, 0.95, 1))
pv, iv = loft(prof_rings)
cols += [(0.93, 0.93, 0.95, 1), (0.85, 0.12, 0.12, 1)]
add("fin", pv, iv, np.array(cols, np.float32))

# ---------------------------------------------------------------- gear
def tube(p0, p1, r0, r1, n=10):
    p0, p1 = np.array(p0, float), np.array(p1, float)
    ax = p1 - p0
    ax /= np.linalg.norm(ax)
    tmp = np.array([1, 0, 0]) if abs(ax[0]) < 0.9 else np.array([0, 1, 0])
    u = np.cross(ax, tmp); u /= np.linalg.norm(u)
    v = np.cross(ax, u)
    t = np.linspace(0, 2 * np.pi, n, endpoint=False)
    r_a = p0 + r0 * (np.outer(np.cos(t), u) + np.outer(np.sin(t), v))
    r_b = p1 + r1 * (np.outer(np.cos(t), u) + np.outer(np.sin(t), v))
    return loft([r_a, r_b])

def pant(cx, cz, bottom_y, length=0.85, hw=0.12, hh=0.22):
    rings = []
    for k, u in enumerate(np.linspace(-1, 1, 11)):
        f = math.sqrt(max(0.0, 1 - u ** 2)) ** 0.8 + 0.02
        z = cz + u * length / 2
        rings.append(ring(cx, bottom_y + hh, z, hw * f, hh * f, n=16, squircle=2.2))
    return loft(rings)

for side in (1, -1):
    p, i = tube((0.50 * side, -0.42, 0.35), (1.05 * side, -GEAR_H + 0.25, 0.30), 0.05, 0.035)
    add(f"mainleg{side}", p, flip(i), (0.25, 0.25, 0.27, 1))
    p, i = pant(1.05 * side, 0.32, -GEAR_H + 0.02)
    add(f"mainpant{side}", p, flip(i), (0.93, 0.93, 0.95, 1))
p, i = tube((0, -0.30, 2.15), (0, -GEAR_H + 0.20, 2.30), 0.045, 0.035)
add("noseleg", p, flip(i), (0.25, 0.25, 0.27, 1))
p, i = pant(0.0, 2.30, -GEAR_H + 0.02, length=0.62, hw=0.09, hh=0.17)
add("nosepant", p, flip(i), (0.93, 0.93, 0.95, 1))

# ---------------------------------------------------------------- nav lights
def sphere(c, r, n=10):
    rings = []
    for k in range(1, n):
        phi = math.pi * k / n
        rr = r * math.sin(phi)
        y = c[1] + r * math.cos(phi)
        t = np.linspace(0, 2 * np.pi, n * 2, endpoint=False)
        rings.append(np.stack([c[0] + rr * np.cos(t), np.full_like(t, y), c[2] + rr * np.sin(t)], 1))
    return loft(rings)

dih_y = -0.40 + 3.85 * math.tan(math.radians(3.5))
p, i = sphere((3.86, dih_y, 0.50), 0.07)
add("navRed", p, i, (1.0, 0.05, 0.05, 1), material="emissiveRed")
p, i = sphere((-3.86, dih_y, 0.50), 0.07)
add("navGreen", p, i, (0.05, 1.0, 0.15, 1), material="emissiveGreen")
p, i = sphere((0.0, 1.30, -2.62), 0.05)
add("navWhite", p, i, (1, 1, 1, 1), material="emissiveWhite")

# ---------------------------------------------------------------- write GLB
materials = {
    "paint": dict(pbrMetallicRoughness=dict(baseColorFactor=[1, 1, 1, 1], metallicFactor=0.15, roughnessFactor=0.45), doubleSided=True),
    "glass": dict(pbrMetallicRoughness=dict(baseColorFactor=[1, 1, 1, 1], metallicFactor=0.0, roughnessFactor=0.1), alphaMode="BLEND", doubleSided=True),
    "emissiveRed": dict(pbrMetallicRoughness=dict(baseColorFactor=[1, 1, 1, 1], metallicFactor=0, roughnessFactor=1), emissiveFactor=[1, 0.05, 0.05]),
    "emissiveGreen": dict(pbrMetallicRoughness=dict(baseColorFactor=[1, 1, 1, 1], metallicFactor=0, roughnessFactor=1), emissiveFactor=[0.05, 1, 0.15]),
    "emissiveWhite": dict(pbrMetallicRoughness=dict(baseColorFactor=[1, 1, 1, 1], metallicFactor=0, roughnessFactor=1), emissiveFactor=[1, 1, 1]),
}
mat_names = list(materials)

bin_chunks = []
buffer_views = []
accessors = []
gl_meshes = []
nodes = []
offset = 0

def push(data, target):
    global offset
    b = data.tobytes()
    pad = (-len(b)) % 4
    bin_chunks.append(b + b"\x00" * pad)
    buffer_views.append(dict(buffer=0, byteOffset=offset, byteLength=len(b), target=target))
    offset += len(b) + pad
    return len(buffer_views) - 1

for m in meshes:
    pos, idx, col = m["pos"], m["idx"], m["col"]
    nor = normals(pos, idx)
    bv = push(pos, 34962)
    accessors.append(dict(bufferView=bv, componentType=5126, count=len(pos), type="VEC3",
                          min=pos.min(0).tolist(), max=pos.max(0).tolist()))
    a_pos = len(accessors) - 1
    bv = push(nor, 34962)
    accessors.append(dict(bufferView=bv, componentType=5126, count=len(nor), type="VEC3"))
    a_nor = len(accessors) - 1
    bv = push(col.astype(np.float32), 34962)
    accessors.append(dict(bufferView=bv, componentType=5126, count=len(col), type="VEC4"))
    a_col = len(accessors) - 1
    flat = idx.astype(np.uint32).reshape(-1)
    bv = push(flat, 34963)
    accessors.append(dict(bufferView=bv, componentType=5125, count=len(flat), type="SCALAR"))
    a_idx = len(accessors) - 1
    gl_meshes.append(dict(name=m["name"], primitives=[dict(attributes=dict(POSITION=a_pos, NORMAL=a_nor, COLOR_0=a_col),
                                                         indices=a_idx, material=mat_names.index(m["mat"]))]))
    nodes.append(dict(name=m["name"], mesh=len(gl_meshes) - 1))

gltf = dict(
    asset=dict(version="2.0", generator="flight-replay make_model.py"),
    scene=0,
    scenes=[dict(nodes=[len(nodes)])],
    nodes=nodes + [dict(name="aircraft", children=list(range(len(nodes))))],
    meshes=gl_meshes,
    materials=[dict(name=k, **v) for k, v in materials.items()],
    accessors=accessors,
    bufferViews=buffer_views,
    buffers=[dict(byteLength=offset)],
)
js = json.dumps(gltf, separators=(",", ":")).encode()
js += b" " * ((-len(js)) % 4)
binb = b"".join(bin_chunks)
out = sys.argv[1]
with open(out, "wb") as f:
    f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binb)))
    f.write(struct.pack("<II", len(js), 0x4E4F534A)); f.write(js)
    f.write(struct.pack("<II", len(binb), 0x004E4942)); f.write(binb)
print("wrote", out, sum(len(m["pos"]) for m in meshes), "verts", sum(len(m["idx"]) for m in meshes), "tris")
