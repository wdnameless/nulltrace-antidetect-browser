"""
NullTrace Icon Generator

Generates every brand/icon artefact from the operator-supplied bitmap master
`assets/brand/nulltrace-icon-source.webp`:
- assets/brand/nulltrace-icon.svg (self-contained SVG wrapper)
- assets/brand/nulltrace-icon.{1024,512,256,128,64,32,16}.png
- assets/brand/nulltrace-icon.ico, assets/brand/favicon.ico, assets/brand/favicon.png
- assets/brand/nulltrace-icon.icns
- resources/icon.png, resources/tray-icon.png, resources/icon.ico
- src-tauri/icons/{icon.ico,icon.icns,32x32.png,128x128.png,128x128@2x.png}
- src/renderer/public/{favicon.ico,favicon.png,nulltrace-icon.256.png}
- release/.icon-ico/icon.ico (when release/ exists)
"""

import base64
import io
import os
import struct
from collections import deque

from PIL import Image

CANVAS_SIZE = 1024
BACKGROUND_TOLERANCE = 28
SOURCE_REL = os.path.join('assets', 'brand', 'nulltrace-icon-source.webp')


def _remove_black_background(image: Image.Image) -> Image.Image:
    """Flood-fill the near-black studio backdrop from the image border, leaving the mark transparent."""
    image = image.convert('RGBA')
    width, height = image.size
    pixels = image.load()
    transparent = [[False] * width for _ in range(height)]
    queue: deque[tuple[int, int]] = deque()

    def is_background(x: int, y: int) -> bool:
        r, g, b, _ = pixels[x, y]
        return max(r, g, b) <= BACKGROUND_TOLERANCE

    def seed(x: int, y: int) -> None:
        if not transparent[y][x] and is_background(x, y):
            transparent[y][x] = True
            queue.append((x, y))

    for x in range(width):
        seed(x, 0)
        seed(x, height - 1)
    for y in range(height):
        seed(0, y)
        seed(width - 1, y)

    while queue:
        x, y = queue.popleft()
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < width and 0 <= ny < height and not transparent[ny][nx] and is_background(nx, ny):
                transparent[ny][nx] = True
                queue.append((nx, ny))

    result = image.copy()
    out = result.load()
    for y in range(height):
        for x in range(width):
            if transparent[y][x]:
                r, g, b, _ = out[x, y]
                out[x, y] = (r, g, b, 0)
    return result


def _centered_square(image: Image.Image) -> Image.Image:
    bbox = image.getbbox()
    if bbox is None:
        raise ValueError('Icon source image is empty')
    cropped = image.crop(bbox)
    side = max(cropped.size)
    margin = round(side * 0.06)
    canvas_side = side + margin * 2
    square = Image.new('RGBA', (canvas_side, canvas_side), (0, 0, 0, 0))
    square.alpha_composite(
        cropped,
        ((canvas_side - cropped.width) // 2, (canvas_side - cropped.height) // 2),
    )
    return square


def _pack_icns(png_map: dict[str, bytes]) -> bytes:
    """Pack PNG-based chunks into an Apple ICNS container."""
    out = io.BytesIO()
    out.write(b'icns')
    total_len = 8
    entries = []
    for tag_str, data in png_map.items():
        entry_len = 8 + len(data)
        total_len += entry_len
        entries.append((tag_str.encode('ascii'), entry_len, data))
    out.seek(0)
    out.write(struct.pack('>4sI', b'icns', total_len))
    for tag, entry_len, data in entries:
        out.write(tag)
        out.write(struct.pack('>I', entry_len))
        out.write(data)
    return out.getvalue()


def main() -> None:
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    source_path = os.path.join(repo_root, SOURCE_REL)
    if not os.path.exists(source_path):
        raise FileNotFoundError(source_path)

    assets_brand = os.path.join(repo_root, 'assets', 'brand')
    resources_dir = os.path.join(repo_root, 'resources')
    release_ico_dir = os.path.join(repo_root, 'release', '.icon-ico')
    tauri_icons_dir = os.path.join(repo_root, 'src-tauri', 'icons')
    public_dir = os.path.join(repo_root, 'src', 'renderer', 'public')

    for directory in (assets_brand, resources_dir, tauri_icons_dir, public_dir):
        os.makedirs(directory, exist_ok=True)

    source = _remove_black_background(Image.open(source_path))
    base_square = _centered_square(source)

    def render(size: int) -> Image.Image:
        return base_square.resize((size, size), Image.Resampling.LANCZOS)

    png_sizes = [1024, 512, 256, 128, 64, 32, 16]
    png_bytes_by_size: dict[int, bytes] = {}
    for size in png_sizes:
        image = render(size)
        buf = io.BytesIO()
        image.save(buf, format='PNG', optimize=True)
        data = buf.getvalue()
        png_bytes_by_size[size] = data
        dest = os.path.join(assets_brand, f'nulltrace-icon.{size}.png')
        with open(dest, 'wb') as f:
            f.write(data)
        print(f'  -> {dest} ({size}x{size})')

    svg_b64 = base64.b64encode(png_bytes_by_size[1024]).decode('ascii')
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" '
        'width="1024" height="1024">\n'
        f'  <image width="1024" height="1024" href="data:image/png;base64,{svg_b64}" />\n'
        '</svg>\n'
    )
    svg_path = os.path.join(assets_brand, 'nulltrace-icon.svg')
    with open(svg_path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(svg)
    print(f'  -> {svg_path}')

    assets_map = {
        os.path.join(resources_dir, 'icon.png'): png_bytes_by_size[256],
        os.path.join(resources_dir, 'tray-icon.png'): png_bytes_by_size[32],
        os.path.join(assets_brand, 'favicon.png'): png_bytes_by_size[32],
        os.path.join(public_dir, 'nulltrace-icon.256.png'): png_bytes_by_size[256],
        os.path.join(public_dir, 'favicon.png'): png_bytes_by_size[32],
    }
    for dest, data in assets_map.items():
        with open(dest, 'wb') as f:
            f.write(data)
        print(f'  -> {dest}')

    ico_sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
    brand_ico_path = os.path.join(assets_brand, 'nulltrace-icon.ico')
    render(1024).save(brand_ico_path, format='ICO', sizes=[(s, s) for s in ico_sizes])
    print(f'  -> {brand_ico_path} (multi-size: {ico_sizes})')
    with open(brand_ico_path, 'rb') as f:
        ico_data = f.read()

    ico_destinations = [
        os.path.join(assets_brand, 'favicon.ico'),
        os.path.join(resources_dir, 'icon.ico'),
        os.path.join(tauri_icons_dir, 'icon.ico'),
        os.path.join(public_dir, 'favicon.ico'),
    ]
    if os.path.isdir(os.path.join(repo_root, 'release')):
        os.makedirs(release_ico_dir, exist_ok=True)
        ico_destinations.append(os.path.join(release_ico_dir, 'icon.ico'))
    for dest in ico_destinations:
        with open(dest, 'wb') as f:
            f.write(ico_data)
        print(f'  -> {dest}')

    icns_map = {
        'icp4': png_bytes_by_size[16],
        'ic11': png_bytes_by_size[32],
        'ic12': png_bytes_by_size[64],
        'ic07': png_bytes_by_size[128],
        'ic08': png_bytes_by_size[256],
        'ic09': png_bytes_by_size[512],
        'ic10': png_bytes_by_size[1024],
    }
    icns_data = _pack_icns(icns_map)
    for dest in (
        os.path.join(assets_brand, 'nulltrace-icon.icns'),
        os.path.join(tauri_icons_dir, 'icon.icns'),
    ):
        with open(dest, 'wb') as f:
            f.write(icns_data)
        print(f'  -> {dest}')

    shell_pngs = {
        os.path.join(tauri_icons_dir, '32x32.png'): png_bytes_by_size[32],
        os.path.join(tauri_icons_dir, '128x128.png'): png_bytes_by_size[128],
        os.path.join(tauri_icons_dir, '128x128@2x.png'): png_bytes_by_size[256],
    }
    for dest, data in shell_pngs.items():
        with open(dest, 'wb') as f:
            f.write(data)
        print(f'  -> {dest}')

    print('\nAll NullTrace icon artefacts generated from the new brand source.')


if __name__ == '__main__':
    main()
