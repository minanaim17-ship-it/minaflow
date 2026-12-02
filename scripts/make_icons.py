"""Generate MinaFlow 'M' app icons: PWA PNGs + Android mipmaps."""
from PIL import Image, ImageDraw
import os

BG = (11, 15, 25, 255)        # #0B0F19
PURPLE = (139, 92, 246, 255)  # #8B5CF6
WHITE = (255, 255, 255, 255)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public")
MIP = os.path.join(ROOT, "android", "app", "src", "main", "res")


def draw_m(draw, cx, cy, size, color, width_ratio=0.16):
    """Geometric bold 'M' centered at (cx, cy), total height = size."""
    w = size * width_ratio
    # centerline vertices, normalized 0..1 within the M box
    pts = [
        (0.00, 1.00), (0.00, 0.00), (0.50, 0.52), (1.00, 0.00), (1.00, 1.00),
    ]
    coords = [(cx + (x - 0.5) * size, cy + (y - 0.5) * size) for x, y in pts]
    for i in range(len(coords) - 1):
        draw.line([coords[i], coords[i + 1]], fill=color, width=max(1, int(w)))
    # square the joints
    r = w / 2
    for x, y in coords:
        draw.ellipse([x - r, y - r, x + r, y + r], fill=color)


def icon_square(px, m_ratio=0.62, bg=BG, mcolor=PURPLE, rounded=False):
    img = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle([0, 0, px - 1, px - 1], radius=int(px * 0.22), fill=bg)
    else:
        d.rectangle([0, 0, px, px], fill=bg)
    s = px * m_ratio
    draw_m(d, px / 2, px / 2, s, mcolor)
    return img


def icon_round(px, m_ratio=0.60):
    img = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse([0, 0, px - 1, px - 1], fill=BG)
    s = px * m_ratio
    draw_m(d, px / 2, px / 2, s, PURPLE)
    return img


def icon_foreground(px):
    """Adaptive-icon foreground: transparent, M inside the 66% safe zone."""
    img = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    s = px * 0.60
    draw_m(d, px / 2, px / 2, s, PURPLE)
    return img


# ── PWA / web icons ──────────────────────────────────────────────────────────
icon_square(192, m_ratio=0.60).save(os.path.join(PUBLIC, "icon-192.png"))
icon_square(512, m_ratio=0.60).save(os.path.join(PUBLIC, "icon-512.png"))
icon_square(180, m_ratio=0.58).save(os.path.join(PUBLIC, "apple-touch-icon.png"))

# ── Android mipmaps ──────────────────────────────────────────────────────────
DENSITIES = {  # name: (launcher px, foreground px)
    "mdpi":    (48, 108),
    "hdpi":    (72, 162),
    "xhdpi":   (96, 216),
    "xxhdpi":  (144, 324),
    "xxxhdpi": (192, 432),
}
for density, (launcher, fg) in DENSITIES.items():
    folder = os.path.join(MIP, f"mipmap-{density}")
    icon_square(launcher, m_ratio=0.58).save(os.path.join(folder, "ic_launcher.png"))
    icon_round(launcher, m_ratio=0.56).save(os.path.join(folder, "ic_launcher_round.png"))
    icon_foreground(fg).save(os.path.join(folder, "ic_launcher_foreground.png"))

print("Icons generated.")
