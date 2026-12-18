#!/usr/bin/env python3
"""
Align and composite an edited crop back onto the original full-frame image,
with optional 3D polynomial LUT relighting of the unedited region and smooth feathered seam blending.
Requires only Pillow (PIL).
"""

import argparse
import math
import os
from PIL import Image, ImageChops, ImageFilter, ImageStat


def parse_box(s):
    parts = [int(v.strip()) for v in s.split(",")]
    if len(parts) != 4:
        raise argparse.ArgumentTypeError("crop-box must be x0,y0,x1,y1")
    return tuple(parts)


def poly_feats(r, g, b):
    r /= 255.0
    g /= 255.0
    b /= 255.0
    return [1.0, r, g, b, r * r, r * g, r * b, g * g, g * b, b * b]


def solve_linear(A, B):
    n = len(A)
    m = len(B[0])
    M = [A[i][:] + B[i][:] for i in range(n)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(M[r][col]))
        M[col], M[piv] = M[piv], M[col]
        div = M[col][col]
        for j in range(col, n + m):
            M[col][j] /= div
        for r in range(n):
            if r != col:
                f = M[r][col]
                if f != 0.0:
                    for j in range(col, n + m):
                        M[r][j] -= f * M[col][j]
    return [[M[i][n + j] for j in range(m)] for i in range(n)]


def align_edited(orig, edited, box):
    x0, y0, x1, y1 = box
    cw, ch = x1 - x0, y1 - y0
    orig_crop = orig.crop(box)

    # Half-scale coarse alignment
    hw, hh = max(32, cw // 2), max(32, ch // 2)
    o_half = orig_crop.resize((hw, hh), Image.Resampling.BILINEAR).convert("L").filter(ImageFilter.FIND_EDGES)
    e_half = edited.resize((int(hw * 1.1), int(hh * 1.1)), Image.Resampling.BILINEAR).convert("L")

    pad_w = max(8, int(hw * 0.05))
    pad_h = max(8, int(hh * 0.05))
    best = (1e18, (cw, ch, 0, 0))
    for w in range(hw - pad_w // 2, hw + pad_w + 1, 2):
        for h in range(hh - pad_h // 2, hh + pad_h + 1, 2):
            ge = e_half.resize((w, h), Image.Resampling.BILINEAR).filter(ImageFilter.FIND_EDGES)
            for ox in range(-pad_w // 2, pad_w // 2 + 1, 2):
                for oy in range(-pad_h // 2, pad_h // 2 + 1, 2):
                    ix0, iy0 = max(6, ox), max(6, oy)
                    ix1, iy1 = min(hw - 6, ox + w - 4), min(hh - 6, oy + h - 4)
                    if ix1 <= ix0 + 10 or iy1 <= iy0 + 10:
                        continue
                    osub = o_half.crop((ix0, iy0, ix1, iy1))
                    gsub = ge.crop((ix0 - ox, iy0 - oy, ix1 - ox, iy1 - oy))
                    rms = ImageStat.Stat(ImageChops.difference(osub, gsub)).rms[0]
                    if rms < best[0]:
                        best = (rms, (w * 2, h * 2, ox * 2, oy * 2))

    bw, bh, box_x, box_y = best[1]

    # 1x fine refinement
    o_1x = orig_crop.convert("L").filter(ImageFilter.FIND_EDGES)
    e_1x = edited.resize((bw + 20, bh + 20), Image.Resampling.LANCZOS).convert("L")
    best1 = (1e18, (bw, bh, box_x, box_y))
    for w in range(bw - 3, bw + 4):
        for h in range(bh - 3, bh + 4):
            ge = e_1x.resize((w, h), Image.Resampling.BILINEAR).filter(ImageFilter.FIND_EDGES)
            for ox in range(box_x - 2, box_x + 3):
                for oy in range(box_y - 2, box_y + 3):
                    ix0, iy0 = max(12, ox), max(12, oy)
                    ix1, iy1 = min(cw - 12, ox + w - 4), min(ch - 12, oy + h - 4)
                    if ix1 <= ix0 + 20 or iy1 <= iy0 + 20:
                        continue
                    osub = o_1x.crop((ix0, iy0, ix1, iy1))
                    gsub = ge.crop((ix0 - ox, iy0 - oy, ix1 - ox, iy1 - oy))
                    rms = ImageStat.Stat(ImageChops.difference(osub, gsub)).rms[0]
                    if rms < best1[0]:
                        best1 = (rms, (w, h, ox, oy))

    fw, fh, fox, foy = best1[1]
    print(f"Aligned edited crop: size=({fw},{fh}) offset=({x0 + fox},{y0 + foy}) rms={best1[0]:.2f}")
    return fw, fh, x0 + fox, y0 + foy


def fit_color_lut(orig, aligned_1x, box):
    x0, y0, x1, y1 = box
    o_blur = orig.filter(ImageFilter.GaussianBlur(radius=2)).load()
    g_blur = aligned_1x.filter(ImageFilter.GaussianBlur(radius=2)).load()
    o_edge = orig.convert("L").filter(ImageFilter.FIND_EDGES).load()

    pairs = []
    step = max(2, int(math.sqrt((x1 - x0) * (y1 - y0) / 35000)))
    for y in range(y0 + 12, y1 - 6, step):
        for x in range(x0 + 12, x1 - 12, step):
            if o_edge[x, y] > 35:
                continue
            or_, og, ob = o_blur[x, y]
            gr, gg, gb = g_blur[x, y]
            if abs(or_ - gr) + abs(og - gg) + abs(ob - gb) > 160:
                continue
            # Emphasize pixels closer to the crop boundary
            dist_edge = min(x - x0, x1 - x, y - y0, y1 - y)
            w = 2.0 if dist_edge < 140 else 1.0
            pairs.append((poly_feats(or_, og, ob), (gr / 255.0, gg / 255.0, gb / 255.0), w))

    nf = 10
    weights = [p[2] for p in pairs]
    Wmat = None
    for it in range(2):
        ATA = [[0.0] * nf for _ in range(nf)]
        ATB = [[0.0] * 3 for _ in range(nf)]
        for idx, (f, tgt, _) in enumerate(pairs):
            w = weights[idx]
            for i in range(nf):
                wi = w * f[i]
                ATB[i][0] += wi * tgt[0]
                ATB[i][1] += wi * tgt[1]
                ATB[i][2] += wi * tgt[2]
                row = ATA[i]
                for j in range(i, nf):
                    row[j] += wi * f[j]
        for i in range(nf):
            for j in range(i):
                ATA[i][j] = ATA[j][i]
            ATA[i][i] += 0.05 if i < 4 else 1.0
        Wmat = solve_linear(ATA, ATB)
        errs = []
        for idx, (f, tgt, base_w) in enumerate(pairs):
            pr = sum(f[k] * Wmat[k][0] for k in range(nf))
            pg = sum(f[k] * Wmat[k][1] for k in range(nf))
            pb = sum(f[k] * Wmat[k][2] for k in range(nf))
            e = math.sqrt((pr - tgt[0]) ** 2 + (pg - tgt[1]) ** 2 + (pb - tgt[2]) ** 2)
            errs.append(e)
            weights[idx] = base_w / max(1.0, e / 0.05)
        print(f"Color LUT IRLS round {it}: mean RGB err = {sum(errs)/len(errs)*255:.2f}/255")

    N = 33
    table = []
    for ib in range(N):
        b = ib * 255.0 / (N - 1)
        for ig in range(N):
            g = ig * 255.0 / (N - 1)
            for ir in range(N):
                r = ir * 255.0 / (N - 1)
                f = poly_feats(r, g, b)
                pr = min(255.0, max(0.0, sum(f[k] * Wmat[k][0] for k in range(nf)) * 255.0))
                pg = min(255.0, max(0.0, sum(f[k] * Wmat[k][1] for k in range(nf)) * 255.0))
                pb = min(255.0, max(0.0, sum(f[k] * Wmat[k][2] for k in range(nf)) * 255.0))
                table.extend([pr / 255.0, pg / 255.0, pb / 255.0])
    return ImageFilter.Color3DLUT(N, table)


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def main():
    parser = argparse.ArgumentParser(description="Stitch edited crop back onto full original image")
    parser.add_argument("--orig", required=True, help="Original full-frame image path")
    parser.add_argument("--edited", required=True, help="Edited crop image path")
    parser.add_argument("--crop-box", required=True, type=parse_box, help="Original crop box x0,y0,x1,y1")
    parser.add_argument("--out", required=True, help="Output stitched image path")
    parser.add_argument("--scale", type=int, default=1, choices=[1, 2], help="Output scale factor (1 or 2)")
    parser.add_argument("--blend", type=int, default=24, help="Feather blend width in 1x pixels")
    parser.add_argument("--no-relight", action="store_true", help="Disable 3D LUT relighting on unedited area")
    args = parser.parse_args()

    orig = Image.open(args.orig).convert("RGB")
    edited = Image.open(args.edited).convert("RGB")
    ow, oh = orig.size
    x0, y0, x1, y1 = args.crop_box
    scale = args.scale
    W, H = ow * scale, oh * scale

    fw, fh, ax, ay = align_edited(orig, edited, args.crop_box)

    aligned_1x = orig.copy()
    aligned_1x.paste(edited.resize((fw, fh), Image.Resampling.LANCZOS), (ax, ay))

    aligned_s = orig.resize((W, H), Image.Resampling.LANCZOS)
    aligned_s.paste(edited.resize((fw * scale, fh * scale), Image.Resampling.LANCZOS), (ax * scale, ay * scale))

    base_s = orig.resize((W, H), Image.Resampling.LANCZOS)
    if not args.no_relight:
        lut = fit_color_lut(orig, aligned_1x, args.crop_box)
        base_s = base_s.filter(lut)

    # Determine which edges of the crop box are interior seams (need feathering)
    blend_s = args.blend * scale
    sx0, sy0, sx1, sy1 = x0 * scale, y0 * scale, x1 * scale, y1 * scale
    seam_left = x0 > 0
    seam_top = y0 > 0
    seam_right = x1 < ow
    seam_bottom = y1 < oh

    res = base_s.copy()
    r_px = res.load()
    g_px = aligned_s.load()

    for y in range(H):
        if y < sy0 or y >= sy1:
            continue
        ay_w = 1.0
        if seam_top and y < sy0 + blend_s:
            ay_w = min(ay_w, smoothstep((y - sy0) / float(blend_s)))
        if seam_bottom and y >= sy1 - blend_s:
            ay_w = min(ay_w, smoothstep((sy1 - 1 - y) / float(blend_s)))
        for x in range(W):
            if x < sx0 or x >= sx1:
                continue
            a = ay_w
            if seam_left and x < sx0 + blend_s:
                a = min(a, smoothstep((x - sx0) / float(blend_s)))
            if seam_right and x >= sx1 - blend_s:
                a = min(a, smoothstep((sx1 - 1 - x) / float(blend_s)))
            if a >= 1.0:
                r_px[x, y] = g_px[x, y]
            elif a > 0.0:
                gr, gg, gb = g_px[x, y]
                br, bg, bb = r_px[x, y]
                ia = 1.0 - a
                r_px[x, y] = (
                    int(round(gr * a + br * ia)),
                    int(round(gg * a + bg * ia)),
                    int(round(gb * a + bb * ia)),
                )

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    res.save(args.out)
    print(f"Saved stitched image ({W}x{H}): {args.out}")


if __name__ == "__main__":
    main()
