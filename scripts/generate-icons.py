"""Génère les icônes de l'application MailMap Prospection (PNG + ICO multi-tailles + Tray)."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BUILD_DIR = ROOT / "build"
BUILD_DIR.mkdir(parents=True, exist_ok=True)


def draw_icon(size: int) -> Image.Image:
    # Dessin en suréchantillonnage 4x pour un anti-aliasing net
    scale = 4
    w = size * scale
    img = Image.new("RGBA", (w, w), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # Fond bleu-noir minuit arrondi (#070b14) avec bordure subtile
    pad = int(w * 0.04)
    radius = int(w * 0.22)
    d.rounded_rectangle(
        [pad, pad, w - pad, w - pad],
        radius=radius,
        fill=(7, 11, 20, 255),
        outline=(10, 132, 255, 110),
        width=max(2, int(w * 0.025)),
    )

    # Halo bleu discret en haut à gauche
    d.ellipse(
        [int(w * 0.14), int(w * 0.12), int(w * 0.62), int(w * 0.60)],
        fill=(10, 132, 255, 36),
    )

    # Épingle cartographique orange (#ff9f0a) centrée en haut
    cx = w * 0.50
    pin_cy = w * 0.42
    pin_r = w * 0.24
    # Triangle pointe vers le bas
    d.polygon(
        [
            (cx - pin_r * 0.78, pin_cy + pin_r * 0.35),
            (cx + pin_r * 0.78, pin_cy + pin_r * 0.35),
            (cx, w * 0.84),
        ],
        fill=(255, 159, 10, 255),
    )
    # Cercle principal de l'épingle
    d.ellipse(
        [cx - pin_r, pin_cy - pin_r, cx + pin_r, pin_cy + pin_r],
        fill=(255, 159, 10, 255),
    )

    # Enveloppe sombre (#0e1524) dessinée à l'intérieur du disque de l'épingle
    env_w = pin_r * 1.15
    env_h = pin_r * 0.78
    ex0, ey0 = cx - env_w / 2, pin_cy - env_h / 2
    ex1, ey1 = cx + env_w / 2, pin_cy + env_h / 2
    d.rounded_rectangle(
        [ex0, ey0, ex1, ey1],
        radius=max(2, int(w * 0.025)),
        fill=(14, 21, 36, 255),
    )
    # Rabat de l'enveloppe en trait clair/bleu
    stroke = max(2, int(w * 0.022))
    d.line(
        [(ex0 + stroke, ey0 + stroke), (cx, pin_cy + env_h * 0.08), (ex1 - stroke, ey0 + stroke)],
        fill=(242, 245, 251, 255),
        width=stroke,
    )

    # Petit point d'accent vert émeraude (#30d158) sur le coin de l'épingle (statut "réponse")
    dot_r = w * 0.065
    dot_cx, dot_cy = w * 0.73, w * 0.27
    d.ellipse(
        [dot_cx - dot_r * 1.35, dot_cy - dot_r * 1.35, dot_cx + dot_r * 1.35, dot_cy + dot_r * 1.35],
        fill=(7, 11, 20, 255),
    )
    d.ellipse(
        [dot_cx - dot_r, dot_cy - dot_r, dot_cx + dot_r, dot_cy + dot_r],
        fill=(48, 209, 88, 255),
    )

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    icon_256 = draw_icon(256)
    icon_256.save(BUILD_DIR / "icon.png", format="PNG")
    tray_32 = draw_icon(32)
    tray_32.save(BUILD_DIR / "tray.png", format="PNG")

    ico_sizes = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    icon_256.save(BUILD_DIR / "icon.ico", format="ICO", sizes=ico_sizes)
    print("Icons generated in", BUILD_DIR)


if __name__ == "__main__":
    main()
