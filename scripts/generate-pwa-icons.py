#!/usr/bin/env python3
"""밤 (Bam-NAS) PWA 아이콘 생성기.

512x512 / 192x192 PNG 두 장을 만든다. 안드로이드 maskable 아이콘으로도
그대로 쓰기 때문에 배경은 가장자리까지 꽉 채우고, 글리프(초승달 + 별)는
안전 영역(지름 80% 원) 안쪽에만 배치한다.

색은 2026-12-20 도범님 요청("색은 연보라색이좋아")에 맞춰 연보라(라벤더)
그라데이션(#d8b4fe → #a78bfa) 배경에 흰 초승달·별을 얹는다. 기존 경남회관
NAS 노란색(#fbbf24→#f59e0b)과 확실히 구분된다.

흰 글리프와 연보라 배경은 밝기 차가 크지 않아 작은 크기에서 경계가 뭉개질 수
있으므로, 글리프 바깥쪽에 짙은 보라(#5b21b6, 투명도 약 45%) 테두리를 2px(192는
1px) 깔아 윤곽을 잡아 준다.

    python3 scripts/generate-pwa-icons.py
"""

from PIL import Image, ImageChops, ImageDraw

S = 4  # 슈퍼샘플링 배율 (안티에일리어싱)

BG_TOP = (216, 180, 254)     # #d8b4fe — 연보라 (위)
BG_BOTTOM = (167, 139, 250)  # #a78bfa — 라벤더 (아래)
EDGE_COLOR = (91, 33, 182)   # #5b21b6 — 흰 글리프 윤곽용 짙은 보라
EDGE_ALPHA = 115             # 0~255


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make_base(size):
    """위→아래 연보라(라벤더) 그라데이션 배경."""
    strip = Image.new('RGB', (1, 256))
    px = strip.load()
    for y in range(256):
        px[0, y] = lerp(BG_TOP, BG_BOTTOM, y / 255)
    return strip.resize((size, size), Image.BILINEAR)


def moon_and_stars(size):
    """흰색 초승달 + 작은 별(반짝임·점) 마스크."""
    k = size / 512.0
    glyph = Image.new('L', (size, size), 0)
    gd = ImageDraw.Draw(glyph)

    def sc(v):
        return round(v * k)

    moon_full = Image.new('L', (size, size), 0)
    md = ImageDraw.Draw(moon_full)
    # 큰 원(달)에서 오른쪽 위로 조금 벗어난 원을 빼서 왼쪽이 두툼한 초승달을 만든다.
    md.ellipse([sc(146), sc(136), sc(352), sc(342)], fill=255)
    cut = Image.new('L', (size, size), 0)
    cd = ImageDraw.Draw(cut)
    cd.ellipse([sc(228), sc(94), sc(420), sc(286)], fill=255)
    moon = ImageChops.subtract(moon_full, cut)
    glyph = ImageChops.lighter(glyph, moon)
    gd = ImageDraw.Draw(glyph)

    def star4(cx, cy, outer, inner, rot=0.0):
        """4각 반짝임 별 (위·오른쪽·아래·왼쪽 꼭짓점)."""
        import math
        pts = []
        for i in range(8):
            r = outer if i % 2 == 0 else inner
            a = math.radians(rot + i * 45.0 - 90.0)
            pts.append((sc(cx + r * math.cos(a)), sc(cy + r * math.sin(a))))
        gd.polygon(pts, fill=255)

    # 큰 반짝임 별 (오른쪽 위)
    star4(372, 138, 30, 8.5)
    # 작은 별 점 두 개
    gd.ellipse([sc(334), sc(96), sc(350), sc(112)], fill=255)     # 위쪽 작은 별
    gd.ellipse([sc(394), sc(206), sc(406), sc(218)], fill=255)    # 오른쪽 아래 점

    return glyph


def dilate(mask, radius):
    """마스크를 상하좌우로 radius 픽셀만큼 넓힌다(모폴로지 팽창, 4방향)."""
    out = mask
    for _ in range(radius):
        acc = out
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            acc = ImageChops.lighter(acc, ImageChops.offset(out, dx, dy))
        out = acc
    return out


def render(target):
    size = target * S
    glyph = moon_and_stars(size)
    mask = glyph.resize((target, target), Image.LANCZOS)

    img = make_base(target)

    # 작은 크기에서도 흰 글리프 윤곽이 살아 있게 바깥쪽에 짙은 보라 테두리를 깐다.
    edge = max(1, round(target * 0.005))  # 512 → 3px, 192 → 1px
    ring = ImageChops.subtract(dilate(mask, edge), mask)
    ring = ring.point(lambda v: round(v * EDGE_ALPHA / 255))
    img = Image.composite(Image.new('RGB', (target, target), EDGE_COLOR), img, ring)

    # 흰색 글리프 얹기
    white = Image.new('RGB', (target, target), (255, 255, 255))
    return Image.composite(white, img, mask)


def main():
    import os

    out_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public')
    os.makedirs(out_dir, exist_ok=True)
    for px in (512, 192):
        image = render(px)
        path = os.path.join(out_dir, f'icon-{px}.png')
        image.save(path, 'PNG', optimize=True)
        print(f'wrote {path} ({image.size[0]}x{image.size[1]})')


if __name__ == '__main__':
    main()
