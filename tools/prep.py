"""Prepare the nine VALMOND looks and worlds with Pillow.

Place the background-removed model PNGs in tools/raw/models/1.png through 9.png
and the world PNGs in tools/raw/worlds/1.png through 9.png.
Install Pillow with `python -m pip install Pillow`, then run
`python tools/prep.py`. Installing NumPy and SciPy speeds up alpha cleanup.
The export includes WebP images and compact PNG and JPEG alternatives.
If the exports exceed the 2 MB budget, the script retries the worlds with
light texture softening at the same dimensions and encoder quality.
"""

from array import array
from importlib import import_module
from pathlib import Path
from shutil import copyfileobj
from tempfile import NamedTemporaryFile, TemporaryDirectory

try:
    Image = import_module("PIL.Image")
    ImageChops = import_module("PIL.ImageChops")
    ImageFilter = import_module("PIL.ImageFilter")
    ImageOps = import_module("PIL.ImageOps")
    features = import_module("PIL.features")
except ModuleNotFoundError as error:
    if error.name != "PIL":
        raise
    raise SystemExit("Install Pillow with `python -m pip install Pillow`.") from error

try:
    np = import_module("numpy")
    ndimage = import_module("scipy.ndimage")
except ImportError:
    np = ndimage = None


LOOKS = range(1, 10)
MODEL_HEIGHT = 1500
MODEL_PADDING = 6
WORLD_VARIANTS = ((2400, 80, ""), (1280, 78, "-sm"))
WORLD_SOFTENING_RADII = (0, 0.8, 1.2)
COMPATIBLE_MODEL_HEIGHT = 720
COMPATIBLE_WORLD_WIDTH = 960
BYTE_LIMIT = 2_000_000


def largest_alpha_shape(alpha):
    """Return a binary mask of the largest eight-connected alpha component."""
    if ndimage is not None:
        labels, _ = ndimage.label(
            np.asarray(alpha) > 0, structure=np.ones((3, 3), dtype=bool)
        )
        counts = np.bincount(labels.ravel())
        counts[0] = 0
        return Image.fromarray((labels == counts.argmax()).astype(np.uint8) * 255)

    width, height = alpha.size
    remaining = bytearray(alpha.tobytes())
    largest = array("I")

    for start, value in enumerate(remaining):
        if value == 0:
            continue
        pending = [start]
        remaining[start] = 0
        component = array("I")
        while pending:
            index = pending.pop()
            component.append(index)
            row, column = divmod(index, width)
            left = max(0, column - 1)
            right = min(width - 1, column + 1)
            for nearby_row in range(max(0, row - 1), min(height - 1, row + 1) + 1):
                row_start = nearby_row * width
                for neighbor in range(row_start + left, row_start + right + 1):
                    if remaining[neighbor]:
                        remaining[neighbor] = 0
                        pending.append(neighbor)
        if len(component) > len(largest):
            largest = component

    mask = bytearray(len(remaining))
    for index in largest:
        mask[index] = 255
    return Image.frombytes("L", alpha.size, bytes(mask))


def fit_model(model, height: int):
    inner_height = height - MODEL_PADDING * 2
    inner_width = max(1, round(model.width * inner_height / model.height))
    fitted = model.resize((inner_width, inner_height), Image.Resampling.LANCZOS)
    return ImageOps.expand(fitted, border=MODEL_PADDING, fill=(0, 0, 0, 0))


def export_model(source: Path, target: Path) -> None:
    with Image.open(source) as raw:
        model = ImageOps.exif_transpose(raw).convert("RGBA")

    alpha = model.getchannel("A")
    minimum, maximum = alpha.getextrema()
    if minimum > 0 or maximum == 0:
        raise ValueError(f"{source} must contain a visible model on transparent pixels.")

    mask = largest_alpha_shape(alpha)
    model.putalpha(ImageChops.multiply(alpha, mask))
    model = model.crop(mask.getbbox())
    fit_model(model, MODEL_HEIGHT).save(target, "WEBP", quality=86, method=6)
    fallback = fit_model(model, COMPATIBLE_MODEL_HEIGHT).quantize(
        colors=128, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE
    )
    fallback.save(target.with_suffix(".png"), "PNG", optimize=True)


def export_world(source: Path, target: Path, number: int, softening_radius: float) -> None:
    with Image.open(source) as raw:
        world = ImageOps.exif_transpose(raw).convert("RGB")

    if softening_radius:
        crop_width = min(world.width, world.height * 16 / 9)
        radius = softening_radius * crop_width / WORLD_VARIANTS[0][0]
        world = world.filter(ImageFilter.GaussianBlur(radius))

    for width, quality, suffix in WORLD_VARIANTS:
        size = (width, width * 9 // 16)
        frame = ImageOps.fit(world, size, method=Image.Resampling.LANCZOS)
        frame.save(target / f"world{number}{suffix}.webp", "WEBP", quality=quality, method=6)

    size = (COMPATIBLE_WORLD_WIDTH, COMPATIBLE_WORLD_WIDTH * 9 // 16)
    fallback = ImageOps.fit(world, size, method=Image.Resampling.LANCZOS)
    fallback.save(target / f"world{number}.jpg", "JPEG", quality=64, optimize=True, progressive=True)


def publish_asset(source: Path, target: Path) -> None:
    # A sibling of the destination inherits its permissions on Windows.
    output = NamedTemporaryFile(dir=target.parent, prefix=f".{target.name}.", delete=False)
    replacement = Path(output.name)
    try:
        with output, source.open("rb") as image:
            copyfileobj(image, output)
        replacement.replace(target)
    finally:
        replacement.unlink(missing_ok=True)


def prepare(root: Path) -> None:
    inputs = [
        Path("tools") / "raw" / kind / f"{number}.png"
        for kind in ("models", "worlds")
        for number in LOOKS
    ]
    missing = [path.as_posix() for path in inputs if not (root / path).is_file()]
    if missing:
        raise FileNotFoundError("Missing source PNGs:\n  " + "\n  ".join(missing))
    if not features.check("webp"):
        raise ValueError("Install a build of Pillow with WebP support.")

    with TemporaryDirectory(prefix=".valmond-prep-", dir=root) as directory:
        staged = Path(directory)
        looks = staged / "looks"
        worlds = staged / "worlds"
        looks.mkdir()
        worlds.mkdir()

        for number in LOOKS:
            export_model(root / "tools" / "raw" / "models" / f"{number}.png", looks / f"look{number}.webp")

        for softening_radius in WORLD_SOFTENING_RADII:
            if softening_radius:
                print(
                    f"Re-exporting worlds to meet the image budget "
                    f"with {softening_radius:g} px of softening at desktop scale."
                )
            for number in LOOKS:
                source = root / "tools" / "raw" / "worlds" / f"{number}.png"
                export_world(source, worlds, number, softening_radius)

            sizes = {path: path.stat().st_size for path in staged.glob("*/*") if path.is_file()}
            total = sum(sizes.values())
            if total < BYTE_LIMIT:
                break
        else:
            largest = sorted(sizes, key=sizes.get, reverse=True)[:5]
            details = "\n".join(f"  {path.name}: {sizes[path]:,} bytes" for path in largest)
            raise ValueError(
                f"The image files total {total:,} bytes. The limit is under {BYTE_LIMIT:,} bytes.\n"
                f"The largest files at the current settings are:\n{details}\n"
                "Supply more compressible source images and run again."
            )

        for folder in ("looks", "worlds"):
            (root / "public" / "assets" / folder).mkdir(parents=True, exist_ok=True)
        for path in sizes:
            publish_asset(path, root / "public" / "assets" / path.relative_to(staged))

    print(f"Prepared {len(sizes)} image files ({total:,} bytes) in {root / 'public' / 'assets'}.")


if __name__ == "__main__":
    try:
        prepare(Path(__file__).resolve().parents[1])
    except (OSError, ValueError) as error:
        raise SystemExit(str(error)) from None
