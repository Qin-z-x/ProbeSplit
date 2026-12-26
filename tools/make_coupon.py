"""Draw an original two-layer continuity coupon in the folder format of JLCEDA 4.1.140.

No vendor parts or symbol libraries. All four document kinds and the one-pin
symbol/land pair are made here. Run format validate and the native readback
before accepting an edited example. Dimensions in this generator are mil.
"""

from __future__ import annotations

import argparse
import itertools
import json
import time
import uuid
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

NAME = "SplitLab"
PART = "PS_CONTACT.1"
# ref, net, side, X, Y (mil)
PADS = [
    ("A1", "STAR", 1, 180, 900),
    ("B1", "STAR", 1, 940, 900),
    ("C1", "STAR", 1, 560, 1150),
    ("A2", "LINK", 1, 1330, 1050),
    ("B2", "LINK", 1, 1330, 250),
    ("C2", "LINK", 2, 2130, 1050),
    ("D2", "LINK", 2, 2130, 250),
    ("A3", "LOOP", 1, 180, 380),
    ("B3", "LOOP", 1, 940, 380),
]
TRACKS = [
    ("STAR", 1, [(180, 900), (560, 900), (940, 900)]),
    ("STAR", 1, [(560, 900), (560, 1150)]),
    ("LINK", 1, [(1330, 1050), (1330, 650), (1330, 250)]),
    ("LINK", 1, [(1330, 650), (2130, 650)]),
    ("LINK", 2, [(2130, 1050), (2130, 650), (2130, 250)]),
    ("LOOP", 1, [(180, 380), (370, 570), (750, 570), (940, 380)]),
    ("LOOP", 1, [(180, 380), (370, 190), (750, 190), (940, 380)]),
]
LAYER_NAMES = [
    "TOP",
    "BOTTOM",
    "TOP_SILK",
    "BOT_SILK",
    "TOP_SOLDER_MASK",
    "BOT_SOLDER_MASK",
    "TOP_PASTE_MASK",
    "BOT_PASTE_MASK",
    "TOP_ASSEMBLY",
    "BOT_ASSEMBLY",
    "OUTLINE",
    "MULTI",
]
INK = [
    "#D94933",
    "#3874CB",
    "#FFD36F",
    "#8AC79B",
    "#A35BB0",
    "#8951AC",
    "#B8BDCE",
    "#A0B0C1",
    "#BDCBA0",
    "#CCA46A",
    "#F7F7FF",
    "#CFBDA0",
]
LINE_STYLE = {
    "strokeColor": None,
    "strokeStyle": None,
    "fillColor": None,
    "strokeWidth": None,
    "fillStyle": None,
    "yAxisDirection": "up",
}


@dataclass(frozen=True)
class Drawing:
    """Shared editor writer for the original coupon and its passive practice sheet."""

    name: str
    pads: list
    tracks: list
    vias: list
    nets: list[str]
    size: tuple[int, int]
    schematic_xy: dict[str, tuple[int, int]]
    extras: list
    mirror_bottom_labels: bool = True

    def key(self, doc):
        return doc if self.name == NAME else self.name + "/" + doc

    def uid(self, doc):
        return code(self.key(doc))


ORIGINAL = Drawing(
    NAME,
    PADS,
    TRACKS,
    [("cross", "LINK", 2130, 650)],
    ["STAR", "LINK", "LOOP"],
    (2400, 1300),
    {
        ref: ({"STAR": 230, "LINK": 480, "LOOP": 730}[net], 520 - 80 * (ord(ref[0]) - 65))
        for ref, net, *_ in PADS
    },
    [],
)


def code(key):
    return uuid.uuid5(
        uuid.NAMESPACE_URL, "https://github.com/Qin-z-x/ProbeSplit/coupon/" + key
    ).hex[:16]


def pack(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


class Document:
    def __init__(self, kind, name, stamp):
        self.records = []
        self.add(
            "DOCHEAD",
            None,
            docType=kind,
            uuid=code(name),
            client=code("writer"),
            updateTime=stamp,
            version=str(stamp),
            editVersion="4.1.140",
        )

    def add(self, kind, identifier, **data):
        header = {"type": kind, "ticket": len(self.records) + 1}
        if identifier is not None:
            header["id"] = identifier if isinstance(identifier, str) else pack(identifier)
        self.records.append(pack(header) + "||" + pack(data) + "|\n")

    def attr(self, parent, key, value, x=None, y=None, *, part=False, show=False):
        attrs = {"partId": PART} if part else {}
        self.add(
            "ATTR",
            code(f"attr{parent}-{key}"),
            **attrs,
            parentId=parent,
            key=key,
            value=value,
            keyVisible=False,
            valueVisible=show,
            x=x,
            y=y,
            rotation=0,
            color=None,
            fillColor=None,
            fontFamily=None,
            fontSize=None,
            underline=False,
            italic=False,
            fontWeight=False,
            align="LEFT_BOTTOM",
            locked=False,
            zIndex=len(self.records),
            yAxisDirection="up",
        )

    def layers(self):
        self.add(
            "CANVAS",
            "CANVAS",
            originX=0,
            originY=0,
            unit="mil",
            gridXSize=5,
            gridYSize=5,
            snapXSize=5,
            snapYSize=5,
            gridType="OUTLETS",
            multiGridType="NONE",
            highlightValue=0.5,
            layerBrightness="NORMAL",
        )
        for i, (kind, color) in enumerate(zip(LAYER_NAMES, INK, strict=True), 1):
            self.add(
                "LAYER",
                ["LAYER", i],
                layerId=i,
                layerType=kind,
                layerName=kind,
                use=True,
                show=True,
                locked=False,
                activeColor=color,
                activateTransparency=1,
                inactiveColor=color,
                inactiveTransparency=0.45,
            )
        self.add(
            "LAYER",
            ["LAYER", 361],
            layerId=361,
            layerType="SUBSTRATE",
            layerName="Core",
            use=True,
            show=False,
            locked=False,
            activeColor="#888888",
            activateTransparency=0.5,
            inactiveColor="#888888",
            inactiveTransparency=0.5,
        )
        for i, z, thickness in [
            (3, 1, 0),
            (7, 2, 0),
            (5, 3, 0.4),
            (1, 1000, 1.378),
            (361, 1001, 59.45),
            (2, 9000, 1.378),
            (6, 10000, 0.4),
            (8, 10001, 0),
            (4, 10002, 0),
        ]:
            self.add(
                "LAYER_PHYS",
                ["LAYER_PHYS", i],
                zIndex=z,
                thickness=thickness,
                material="FR4" if i == 361 else None,
                permittivity=4.4 if i == 361 else None,
                lossTangent=0.02 if i == 361 else None,
                isKeepIsland=True,
            )
        self.add("ACTIVE_LAYER", "ACTIVE_LAYER", layerId=1)

    def pcb_attr(self, ref, key, value, layer, x, y, mirror_bottom_labels=True):
        visible = key == "Designator"
        self.add(
            "ATTR",
            code(f"{ref}-{key}"),
            groupId=0,
            layerId=3 if layer == 1 else 4,
            parentId=code("pad" + ref),
            x=x - 32 if visible else None,
            y=y + 44 if visible else None,
            key=key,
            value=value,
            keyVisible=False,
            valueVisible=visible,
            fontFamily="default",
            fontSize=38,
            strokeWidth=6,
            bold=0,
            italic=0,
            origin="LEFT_BOTTOM",
            angle=0,
            reverse=False,
            expansion=0,
            mirror=layer == 2 and mirror_bottom_labels,
            locked=False,
            zIndex=-1,
        )


def library(stamp):
    s = Document("SYMBOL", "symbol", stamp)
    s.add(
        "META",
        "META",
        title="PS_CONTACT",
        description="Single probe contact",
        tags=[],
        docType=2,
        source="",
    )
    s.add("CANVAS", "CANVAS", originX=0, originY=0, yAxisDirection="up")
    s.add("PART", PART, title=PART, BBOX=[-6, -6, 6, 6])
    s.attr("", "Symbol", "PS_CONTACT", part=True)
    s.attr("", "Designator", "P?", part=True)
    s.add(
        "CIRCLE",
        "e1",
        partId=PART,
        groupId="",
        locked=False,
        zIndex=1,
        centerX=0,
        centerY=0,
        radius=5,
        **LINE_STYLE,
    )
    s.add(
        "PIN",
        "e2",
        partId=PART,
        groupId="",
        locked=False,
        zIndex=2,
        display=True,
        x=-20,
        y=0,
        length=15,
        rotation=0,
        color=None,
        pinShape="NONE",
        yAxisDirection="up",
    )
    for name, value in [("Pin Name", "SENSE"), ("Pin Number", "1"), ("Pin Type", "Undefined")]:
        s.attr("e2", name, value, -20, 0, part=True)
    f = Document("FOOTPRINT", "footprint", stamp)
    f.add(
        "META", "META", title="PS_LAND_56MIL", description="Bare copper witness", tags=[], source=""
    )
    f.layers()
    f.add(
        "PAD",
        "e1",
        groupId=0,
        netName="",
        layerId=1,
        num="1",
        centerX=0,
        centerY=0,
        padAngle=0,
        hole=None,
        defaultPad={"padType": "ELLIPSE", "width": 56, "height": 56},
        specialPad=[],
        padOffsetX=0,
        padOffsetY=0,
        relativeAngle=0,
        plated=False,
        padType="NORMAL",
        topSolderExpansion=2,
        bottomSolderExpansion=2,
        topPasteExpansion=-40,
        bottomPasteExpansion=-40,
        locked=False,
        zIndex=1,
        connectMode=None,
        spokeSpace=None,
        spokeWidth=None,
        spokeAngle=None,
        padLen=0,
    )
    device = Document("DEVICE", "device", stamp)
    device.add(
        "META",
        "META",
        title="PS_SENSE",
        source="",
        tags=[],
        images=[],
        attributes={
            "Symbol": code("symbol"),
            "Footprint": code("footprint"),
            "Designator": "P?",
            "Convert to PCB": "yes",
            "Add into BOM": "no",
            "Name": "PS_SENSE",
            "Value": "SENSE",
        },
    )
    return s.records + f.records + device.records


def schematic(stamp, drawing=ORIGINAL):
    sch = Document("SCH", drawing.key("schematic"), stamp)
    sch.add("META", "META", title="Schematic1", board=drawing.uid("board"), source="", zIndex=None)
    page = Document("SCH_PAGE", drawing.key("sheet"), stamp)
    page.add("META", "META", title="P1", schematic=drawing.uid("schematic"), source="", zIndex=1)
    page.add("CANVAS", "CANVAS", originX=0, originY=0)
    for n, (ref, net, _, _, _) in enumerate(drawing.pads, 1):
        x, y = drawing.schematic_xy[ref]
        comp = code("symbol" + ref)
        page.add(
            "COMPONENT",
            comp,
            partId=PART,
            x=x,
            y=y,
            rotation=0,
            isMirror=False,
            zIndex=10 * n,
            yAxisDirection="up",
            attrs={
                "Devices": "[]",
                "Footprints": "[]",
                "Symbols": "[]",
                "DeviceName": None,
                "FootprintName": None,
                "SymbolName": None,
                "pinClass": {},
                "differentialPairClass": {},
            },
        )
        page.attr(comp, "Symbol", code("symbol"))
        page.attr(comp, "Device", code("device"))
        page.attr(comp, "Footprint", code("footprint"))
        page.attr(comp, "Unique ID", f"PS{n}")
        page.attr(comp, "Designator", ref, x - 8, y + 10, show=True)
        group = code("wire" + ref)
        page.add("WIRE", group, groupId="", locked=False, zIndex=n * 10 + 5)
        page.add(
            "LINE",
            code("stub" + ref),
            lineGroup=group,
            startX=x - 20,
            startY=y,
            endX=x - 100,
            endY=y,
            **LINE_STYLE,
        )
        page.attr(group, "NET", net, x - 85, y + 3, show=True)
    return sch.records, page.records


def layout(stamp, drawing=ORIGINAL):
    width, height = drawing.size
    pcb = Document("PCB", drawing.key("pcb"), stamp)
    pcb.add(
        "META", "META", title="PCB1", board=drawing.uid("board"), parent="", source="", zIndex=None
    )
    pcb.layers()
    for name in ("", *drawing.nets):
        pcb.add(
            "NET",
            ["NET", name],
            netType=None,
            specialColor=None,
            retLine=True,
            differentialName=None,
            isPositiveNet=False,
            equalLengthGroupName=None,
        )
    for n, (ref, net, layer, x, y) in enumerate(drawing.pads, 1):
        uid = code("pad" + ref)
        pcb.add(
            "COMPONENT",
            uid,
            groupId=0,
            layerId=layer,
            x=x,
            y=y,
            angle=0,
            attrs={
                "Unique ID": f"PS{n}",
                "Channel ID": f"$1I{n}",
                "Group ID": "",
                "Reuse Block": "",
                "DeviceName": pack({"name": "PS_SENSE", "source": "", "uuid": code("device")}),
                "Devices": "[]",
                "Footprints": "[]",
            },
            locked=False,
            zIndex=-1,
            footprintPrimitives=True,
        )
        for key, val in [
            ("Device", code("device")),
            ("Footprint", code("footprint")),
            ("Designator", ref),
        ]:
            pcb.pcb_attr(ref, key, val, layer, x, y, drawing.mirror_bottom_labels)
        pcb.add("PAD_NET", ["PAD_NET", uid, "1", "e1"], padNet=net, padLen=None, attrsMap={})
    pcb.add(
        "POLY",
        code("edge"),
        groupId=0,
        netName="",
        layerId=11,
        width=4,
        path=["R", 0, height, width, height, 0, 0],
        locked=True,
        zIndex=-1,
        polyType="NORMAL",
    )
    for i, (net, layer, path) in enumerate(drawing.tracks):
        for j, ((x, y), (x2, y2)) in enumerate(itertools.pairwise(path)):
            pcb.add(
                "LINE",
                code(f"line-{i}-{j}"),
                groupId=0,
                netName=net,
                layerId=layer,
                width=12,
                startX=x,
                startY=y,
                endX=x2,
                endY=y2,
                locked=False,
                zIndex=-1,
            )
    for key, net, x, y in drawing.vias:
        pcb.add(
            "VIA",
            code(key),
            groupId=0,
            netName=net,
            centerX=x,
            centerY=y,
            holeDiameter=12,
            viaDiameter=26,
            viaType="NORMAL",
            ruleName="",
            topSolderExpansion=None,
            bottomSolderExpansion=None,
            locked=False,
            zIndex=-1,
        )
    for kind, key, attrs in drawing.extras:
        pcb.add(kind, code(key), **attrs)
    return pcb.records


def create(root: Path, drawing=ORIGINAL):
    if not drawing.name.isalnum():
        raise ValueError("工程名只接受字母或数字")
    stamp = int(time.time() * 1000)
    date = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    def entry(key, **attrs):
        return {drawing.uid(key): {"uuid": drawing.uid(key), **attrs}}

    common = {"source": "", "version": str(stamp), "updateTime": stamp}
    profile = {
        "boards": entry("board", title="Board1", zIndex=1),
        "schematics": entry("schematic", board=drawing.uid("board"), name="Schematic1", **common),
        "sheets": entry(
            "sheet", title="P1", schematic_uuid=drawing.uid("schematic"), zIndex=1, **common
        ),
        "pcbs": entry("pcb", title="PCB1", board=drawing.uid("board"), parent_uuid="", **common),
        "panels": {},
        "blockSymbols": {},
        "owner": {},
        "simSchematics": {},
        "simulations": {},
    }
    index = {
        "name": drawing.name,
        "created_at": date,
        "updated_at": date,
        "content": "",
        "archive": False,
        "cbb_project": 0,
        "thumb": "",
        "ticket": 1,
        "g_ticket": 1,
        "boards": [],
        "block_symbol_attrs_groups": {},
        "default_sheet": "",
        "branch_uuid": "",
        "pcb_count": 1,
        "format": "folder",
        "profile": profile,
        "config": {"defaultSheet": "", "settings": {}},
    }
    sch, page = schematic(stamp, drawing)
    parts = library(stamp)
    root.mkdir(parents=True, exist_ok=False)
    for rel, rows in [
        ("sch/Schematic1/Schematic1.ecfg", sch),
        ("sch/Schematic1/P1.esch2", parts + page),
        ("pcb/PCB1.epcb2", parts + layout(stamp, drawing)),
    ]:
        dest = root / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text("".join(rows), encoding="utf8", newline="\n")
    manifest = root / f"{drawing.name}.eprj3"
    manifest.write_text(json.dumps(index, indent=2) + "\n", encoding="utf8", newline="\n")
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("new_directory", type=Path)
    print(create(parser.parse_args().new_directory))
