"""Narrow witness for circular flashes in untransformed JLCEDA X45 millimetre exports.

This does not implement arbitrary Gerber parsing, image composition or DFM.
"""

from __future__ import annotations

import base64
import io
import math
import re
import zipfile

from . import ProbeError
from .board import require
from .bridge import Bridge
from .stencil import clearance, parse_paste

EXPORT = """
const file=await eda.pcb_ManufactureData.getGerberFile("ProbeSplit",false,"mm");
if(!file?.size)throw Error("没有获得 Gerber 文件");
return await new Promise((resolve,reject)=>{
    const r=new FileReader();
    r.onload=()=>resolve(String(r.result).split(",")[1]);
    r.onerror=()=>reject(Error("Gerber 读取失败"));
    r.readAsDataURL(file);
});
"""


def export_files(cli: Bridge, sid: str) -> bytes:
    value = cli.invoke(sid, EXPORT)
    return base64.b64decode(value, validate=True)


def flashes(text: str, xy: list[float]):
    require("%FSLAX45Y45*%" in text and "%MOMM*%" in text, "仅支持嘉立创 X45 绝对毫米 Gerber")
    require(
        not re.search(r"%(?:SR|MI|OF|SF|LR|LM|LS|LP[C])", text),
        "有镜像、重复、反相或变换，不能用简化闪绘检查",
    )
    tools = {n: float(size) for n, size in re.findall(r"%ADD(\d+)C,([\d.]+)\*%", text)}
    active = None
    found = []
    for line in text.splitlines():
        line = line.strip()
        if select := re.fullmatch(r"(?:G54)?D(\d{2,})\*", line):
            active = select[1]
        elif flash := re.fullmatch(r"(?:G0?1)?X(-?\d+)Y(-?\d+)D0?3\*", line):
            x, y = int(flash[1]) / 1e5, int(flash[2]) / 1e5
            if math.dist((x, y), xy) < 0.003:
                require(active in tools, "目标位置存在非圆闪绘")
                found.append(tools[active])
        elif "D03*" in line:
            raise ProbeError("不能核对省略坐标的闪绘")
    return found


def verify_flashes(data: bytes, items: list[dict], diameter: float):
    results = []
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        require(sum(e.file_size for e in archive.infolist()) < 64 * 1024**2, "制造包超出检查上限")
        require(archive.testzip() is None, "制造包 CRC 异常")
        for p in items:
            prefix = "GT" if p["layer"] == 1 else "GB"

            def read(code, prefix=prefix, xy=p["xy"]):
                files = [name for name in archive.namelist() if name.endswith("." + prefix + code)]
                require(len(files) == 1, f"找不到唯一的 {prefix + code} 文件")
                raw = archive.read(files[0]).decode("utf-8-sig")
                values = flashes(raw, xy)
                if code == "P":
                    require(not values, f"测试点仍有锡膏闪绘 {values}")
                    gap = clearance(parse_paste(raw), xy, diameter)
                    require(gap is None or gap > 0.003, "存在覆盖测试焊盘或离其过近的锡膏开口")
                return values

            copper = read("L")
            mask = read("S")
            paste = read("P")
            require(
                len(copper) == 1 and abs(copper[0] - diameter) < 0.003, "未发现匹配的铜焊盘闪绘"
            )
            require(len(mask) == 1 and abs(mask[0] - diameter - 0.1) < 0.003, "阻焊开窗闪绘不符")
            results.append(
                {
                    "pin": p["pin"],
                    "copper_mm": copper[0],
                    "mask_mm": mask[0],
                    "paste_flashes": len(paste),
                }
            )
    return results
