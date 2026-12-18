import re
from io import BytesIO

from fastapi import HTTPException
from PIL import Image, ImageOps
import pillow_avif  # noqa: F401


AVATAR_MAX_BYTES = 5 * 1024 * 1024
_MAX_DIMENSION = 4096
_MAX_PIXELS = _MAX_DIMENSION ** 2
Image.MAX_IMAGE_PIXELS = min(Image.MAX_IMAGE_PIXELS or _MAX_PIXELS, _MAX_PIXELS)

_FORMATS = {
    "PNG": ("PNG", "image/png"),
    "JPEG": ("JPEG", "image/jpeg"),
    "WEBP": ("WEBP", "image/webp"),
    "GIF": ("PNG", "image/png"),
    "AVIF": ("PNG", "image/png"),
}
_JPEG_MARKER = re.compile(rb"\xff+([^\xff])")


def _complete_png(data: bytes) -> bool:
    offset = 8
    while offset + 12 <= len(data):
        size = int.from_bytes(data[offset:offset + 4], "big")
        chunk_type = data[offset + 4:offset + 8]
        offset += size + 12
        if chunk_type == b"IEND":
            return size == 0 and offset == len(data)
    return False


def _complete_jpeg(data: bytes) -> bool:
    offset = 2
    in_scan = False
    while marker := _JPEG_MARKER.search(data, offset):
        if not in_scan and marker.start() != offset:
            return False
        tag = marker[1][0]
        offset = marker.end()
        if in_scan and (tag == 0 or 0xD0 <= tag <= 0xD7):
            continue
        if tag == 0xD9:
            return offset == len(data)
        length = int.from_bytes(data[offset:offset + 2], "big")
        if length < 2:
            return False
        in_scan = tag == 0xDA
        offset += length
    return False


def _complete_container(data: bytes, image_format: str) -> bool:
    # Pillow decoders can accept bytes after the end of an otherwise valid image.
    if image_format == "PNG":
        return _complete_png(data)
    if image_format == "JPEG":
        return _complete_jpeg(data)
    if image_format == "GIF":
        return data.endswith(b";")
    if image_format == "AVIF":
        return data[4:8] == b"ftyp"
    return int.from_bytes(data[4:8], "little") + 8 == len(data)


def sanitize_avatar(data: bytes) -> tuple[bytes, str]:
    try:
        with Image.open(BytesIO(data), formats=list(_FORMATS)) as image:
            image_format = image.format
            if (
                image_format not in _FORMATS
                or max(image.size) > _MAX_DIMENSION
                or getattr(image, "is_animated", False)
                or not _complete_container(data, image_format)
            ):
                raise ValueError("Invalid avatar image")
            image.verify()
        with Image.open(BytesIO(data), formats=[image_format]) as image:
            ImageOps.exif_transpose(image, in_place=True)
            has_alpha = "A" in image.getbands() or "transparency" in image.info
            output_format, mime_type = _FORMATS[image_format]
            mode = "RGBA" if has_alpha and output_format != "JPEG" else "RGB"
            with image.convert(mode) as clean:
                clean.info.clear()
                with BytesIO() as output:
                    clean.save(output, format=output_format)
                    if output.tell() > AVATAR_MAX_BYTES:
                        raise HTTPException(413, "Avatar exceeds the 5 MiB size limit")
                    return output.getvalue(), mime_type
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise HTTPException(400, "Avatar must be a valid PNG, JPEG, or WebP image up to 4096 × 4096") from None
