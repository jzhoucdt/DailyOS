import re
from collections.abc import Iterable
from http import HTTPStatus
from xml.etree import ElementTree as ET

from fastapi import HTTPException, Request, Response

D = "{DAV:}"
C = "{urn:ietf:params:xml:ns:caldav}"
CS = "{http://calendarserver.org/ns/}"
ET.register_namespace("D", D[1:-1])
ET.register_namespace("C", C[1:-1])
ET.register_namespace("CS", CS[1:-1])

MAX_XML_BYTES = 256 * 1024
UNSAFE_XML = re.compile(r"<!\s*(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)


async def limited_body(request: Request, limit: int) -> bytes:
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > limit:
            raise HTTPException(413, "CalDAV request body exceeds the size limit")
        body.extend(chunk)
    return bytes(body)


async def read_xml(request: Request) -> ET.Element | None:
    body = await limited_body(request, MAX_XML_BYTES)
    try:
        document = body.decode("utf-8-sig")
        if UNSAFE_XML.search(document) or "\x00" in document:
            raise ValueError("Unsafe XML declaration")
        return ET.fromstring(document) if document.strip() else None
    except (UnicodeError, ValueError, ET.ParseError) as exc:
        raise HTTPException(400, "Invalid or unsafe CalDAV XML") from exc


def xml_response(root: ET.Element, status: int = 207) -> Response:
    return Response(
        ET.tostring(root, encoding="utf-8", xml_declaration=True),
        status_code=status,
        media_type="application/xml; charset=utf-8",
    )


def dav_error(tag: str, status: int = 403, href: str | None = None) -> Response:
    root = ET.Element(D + "error")
    condition = ET.SubElement(root, tag)
    if href is not None:
        ET.SubElement(condition, D + "href").text = href
    return xml_response(root, status)


def element(tag: str, text: str | None = None, *children: ET.Element, **attrs: str) -> ET.Element:
    result = ET.Element(tag, attrs)
    result.text = text
    result.extend(children)
    return result


def href_property(tag: str, href: str) -> ET.Element:
    return element(tag, None, element(D + "href", href))


def _status(code: int) -> str:
    return f"HTTP/1.1 {code} {HTTPStatus(code).phrase}"


def add_response(
    root: ET.Element,
    href: str,
    properties: dict[str, ET.Element],
    requested: Iterable[str],
    *,
    propnames: bool = False,
) -> None:
    response = ET.SubElement(root, D + "response")
    ET.SubElement(response, D + "href").text = href
    found, missing = [], []
    for tag in dict.fromkeys(requested):
        if tag in properties:
            found.append(ET.Element(tag) if propnames else properties[tag])
        else:
            missing.append(ET.Element(tag))
    for code, props in ((200, found), (404, missing)):
        if props or (code == 200 and not missing):
            propstat = ET.SubElement(response, D + "propstat")
            ET.SubElement(propstat, D + "prop").extend(props)
            ET.SubElement(propstat, D + "status").text = _status(code)


def add_missing(root: ET.Element, href: str) -> None:
    response = ET.SubElement(root, D + "response")
    ET.SubElement(response, D + "href").text = href
    ET.SubElement(response, D + "status").text = _status(404)
