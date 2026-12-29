from pathlib import Path
from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parent.parent
ASSET_DIR = ROOT / "assets"
ICON_PATH = ASSET_DIR / "yijianxiao.ico"
PREVIEW_PATH = ASSET_DIR / "yijianxiao-icon.png"
CANVAS = 1024
SCALE = CANVAS / 256


def s(value):
    return round(value * SCALE)


def four_point_star(center_x, center_y, outer, inner):
    cx, cy = s(center_x), s(center_y)
    outer, inner = s(outer), s(inner)
    return [
        (cx, cy - outer),
        (cx + inner, cy - inner),
        (cx + outer, cy),
        (cx + inner, cy + inner),
        (cx, cy + outer),
        (cx - inner, cy + inner),
        (cx - outer, cy),
        (cx - inner, cy - inner),
    ]


ASSET_DIR.mkdir(parents=True, exist_ok=True)
image = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)

draw.rounded_rectangle(
    (s(8), s(8), s(248), s(248)),
    radius=s(54),
    fill=(16, 21, 16, 255),
    outline=(47, 58, 47, 255),
    width=s(3),
)
draw.polygon(
    [(s(78), s(64)), (s(78), s(192)), (s(184), s(128))],
    fill=(184, 243, 74, 255),
)

sparkle_shadow = four_point_star(198, 58, 38, 11)
draw.polygon(sparkle_shadow, fill=(16, 21, 16, 255))
sparkle = four_point_star(198, 58, 31, 8)
draw.polygon(sparkle, fill=(255, 255, 250, 255))
draw.ellipse(
    (s(190), s(50), s(206), s(66)),
    fill=(255, 255, 250, 255),
)

image.save(PREVIEW_PATH, format="PNG", optimize=True)
image.save(
    ICON_PATH,
    format="ICO",
    sizes=[(16, 16), (24, 24), (32, 32), (40, 40), (48, 48), (64, 64), (128, 128), (256, 256)],
)

print(PREVIEW_PATH)
print(ICON_PATH)
