"""Small optional file picker. Analysis stays in the same scan() path as the CLI."""

from __future__ import annotations

import os
import queue
import secrets
import threading
import webbrowser
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from . import ProbeError, __version__
from .board import require
from .survey import scan


@dataclass(frozen=True)
class Request:
    source: Path
    folder: Path
    cli: str | None = None
    manufacturing: bool = True

    @property
    def native(self):
        return self.source.suffix.lower() == ".eprj3"

    def destination(self):
        require(self.source.is_file(), "请先选择可信的工程或快照文件")
        require(not self.folder.is_file(), "报告位置应为目录")
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        return self.folder.absolute() / f"ProbeSplit-{stamp}-{secrets.token_hex(3)}"


def process(req: Request, post):
    """Queue text and paths only. Never touch Tk or open the report on a worker."""
    dest = None
    try:
        dest = req.destination()
        result = scan(
            req.source,
            dest,
            cli=req.cli,
            scratch=dest / "work",
            verify=True,
            export_cam=req.native and req.manufacturing,
            progress=lambda msg: post(("progress", msg, None)),
        )
        summary = f"可分析 {result['passed']} 网    未判定 {result['unavailable']} 网"
        post(("done", summary, dest / "index.html"))
    except (ProbeError, OSError) as exc:
        reason = str(exc)
        if dest is not None and "inventory.json" in reason:
            reason += f"\n{dest}"
        post(("error", reason, None))
    except Exception as exc:  # noqa: BLE001 - the UI must leave the busy state on worker errors
        post(("error", f"检查中断，未给出结论。{type(exc).__name__} · {exc}", None))


def launch(source: Path | None, folder: Path, cli: str | None):
    try:
        import tkinter as tk
        from tkinter import filedialog, messagebox, ttk
    except ImportError as exc:
        raise ProbeError("当前 Python 缺少 Tk，请安装 tkinter 或使用 scan 命令") from exc
    try:
        app = tk.Tk()
    except tk.TclError as exc:
        raise ProbeError("无法打开桌面。无图形环境请用 scan 命令") from exc

    paper, ink, weak, pine, copper = "#F3F6F4", "#112F34", "#4D676C", "#087566", "#FFBB68"
    font = "Microsoft YaHei UI" if os.name == "nt" else "TkDefaultFont"
    app.title("断点罗盘 · 整板检查")
    app.configure(bg=paper)
    app.columnconfigure(0, weight=1)
    app.resizable(True, False)
    app.minsize(660, 1)
    sample = Path("examples/splitlab.json")
    if source is None and sample.is_file():
        source = sample
    chosen = tk.StringVar(value=str(source.absolute()) if source else "")
    output = tk.StringVar(value=str(folder.absolute()))
    exe = tk.StringVar(value=cli or os.environ.get("JLCEDA_CLI", ""))
    extra = tk.BooleanVar(value=True)
    status = tk.StringVar()
    busy = False
    report: Path | None = None
    inbox = queue.SimpleQueue()
    controls = []
    heading = tk.Frame(app, bg=ink, padx=28, pady=18)
    heading.grid(row=0, column=0, sticky="ew")
    heading.columnconfigure(1, weight=1)
    tk.Label(heading, text="断点罗盘", bg=ink, fg="white", font=(font, 17, "bold")).grid(
        row=0, column=0, sticky="w"
    )
    tk.Label(
        heading,
        text="PROBESPLIT  /  " + __version__,
        bg=ink,
        fg=copper,
        font=("Consolas", 10, "bold"),
    ).grid(row=0, column=1, sticky="w", padx=14)
    tk.Label(heading, text="整板检查", bg=ink, fg="#DDEBE7", font=(font, 11)).grid(
        row=0, column=2, sticky="e"
    )
    body = tk.Frame(app, bg=paper, padx=28, pady=22)
    body.grid(row=1, column=0, sticky="ew")
    body.columnconfigure(0, weight=1)

    def label(text, row, bold=False):
        tk.Label(
            body,
            text=text,
            anchor="w",
            fg=ink if bold else weak,
            bg=paper,
            font=(font, 10, "bold" if bold else "normal"),
        ).grid(row=row, column=0, columnspan=2, sticky="ew", pady=(0, 6))

    def action(parent, title, fn, accent=False):
        return tk.Button(
            parent,
            text=title,
            command=fn,
            font=(font, 10, "bold"),
            bg=pine if accent else "#DFEAE7",
            fg="white" if accent else ink,
            activebackground="#1A635C" if accent else "#CFE4DB",
            activeforeground="white" if accent else ink,
            disabledforeground="#97AAA6",
            relief="flat",
            borderwidth=0,
            cursor="hand2",
            padx=17,
            pady=6,
        )

    def field(row, title, variable, text, pick):
        label(title, row, True)
        line = tk.Entry(
            body,
            textvariable=variable,
            state="readonly",
            font=(font, 10),
            width=55,
            readonlybackground="white",
            fg=ink,
            relief="flat",
            highlightthickness=1,
            highlightbackground="#CDD9D6",
            highlightcolor=pine,
        )
        line.grid(row=row + 1, column=0, sticky="ew", ipady=7, pady=(0, 14))

        def refresh(*_):
            line.after_idle(lambda: line.xview_moveto(1.0))

        variable.trace_add("write", refresh)
        refresh()

        def select():
            path = pick()
            if path:
                variable.set(str(Path(path).absolute()))
                configure()

        btn = action(body, text, select)
        btn.grid(row=row + 1, column=1, padx=(10, 0), pady=(0, 14), sticky="ew")
        controls.append(btn)
        return btn

    field(
        0,
        "01   选择已保存的工程索引或快照",
        chosen,
        "选择文件",
        lambda: filedialog.askopenfilename(
            parent=app,
            title="选择工程索引或快照",
            filetypes=[
                ("工程或快照", "*.eprj3 *.json"),
                ("嘉立创专业版", "*.eprj3"),
                ("断点罗盘快照", "*.json"),
            ],
        ),
    )
    field(
        2,
        "02   报告位置   ·   每次检查新建一个子目录",
        output,
        "选择目录",
        lambda: filedialog.askdirectory(parent=app, title="选择原工程以外的位置"),
    )
    program = field(
        4,
        "03   嘉立创专业版   ·   仅原生工程需要，可留空使用系统路径",
        exe,
        "选择程序",
        lambda: filedialog.askopenfilename(
            parent=app,
            title="选择可信的嘉立创专业版程序",
            filetypes=[("嘉立创专业版", "lceda-pro.exe lceda-pro")],
        ),
    )
    check = tk.Checkbutton(
        body,
        text="在临时副本导出生产文件，复算通断指纹（耗时较长）",
        variable=extra,
        font=(font, 10),
        bg=paper,
        fg=ink,
        activebackground=paper,
        selectcolor="white",
        anchor="w",
    )
    check.grid(row=6, column=0, columnspan=2, sticky="ew", pady=(0, 12))
    controls.append(check)
    label("仅用于断电、未装件、无外部连接的双层裸板。请只打开可信工程。", 7)
    label("报告内含整板布局，保存在本机，请按工程权限分享。", 8)
    bar = ttk.Progressbar(body, mode="determinate")
    bar.grid(row=9, column=0, columnspan=2, sticky="ew", pady=(14, 8))
    result_label = tk.Label(
        body, textvariable=status, font=(font, 10), fg=weak, bg=paper, anchor="w", justify="left"
    )
    result_label.grid(row=10, column=0, columnspan=2, sticky="ew")
    strip = tk.Frame(body, bg=paper)
    strip.grid(row=11, column=0, columnspan=2, sticky="ew", pady=(18, 0))
    strip.columnconfigure(0, weight=1)

    def configure():
        nonlocal report
        report = None
        bar.configure(mode="determinate", value=0)
        show.configure(state="disabled")
        native = Path(chosen.get()).suffix.lower() == ".eprj3"
        state = "normal" if native else "disabled"
        program.configure(state=state)
        check.configure(state=state)
        start.configure(state="normal" if chosen.get() else "disabled")
        result_label.configure(fg=weak)
        if not chosen.get():
            status.set("选择 .eprj3 或断点罗盘 JSON 文件")
        elif native:
            status.set("请先保存并关闭原工程。首次打开副本可能需要几分钟。")
        else:
            status.set("快照模式   /   无需启动嘉立创客户端，包含独立铜几何复算")

    def drain():
        nonlocal busy, report
        while True:
            try:
                kind, msg, path = inbox.get_nowait()
            except queue.Empty:
                app.after(100, drain)
                return
            if kind == "progress":
                status.set(msg[:46])
                continue
            busy = False
            bar.stop()
            for obj in controls:
                obj.configure(state="normal")
            configure()
            if kind == "error":
                result_label.configure(fg="#A4402D")
                status.set("检查未完成   /   请核对输入和输出位置")
                messagebox.showerror("无法给出可靠结论", msg, parent=app)
            else:
                report = path
                result_label.configure(fg=pine)
                status.set(msg + "    ·    " + report.parent.name)
                bar.configure(value=100)
                show.configure(state="normal")
                show.focus_set()
            return

    def run():
        nonlocal busy, report
        if busy:
            return
        req = Request(Path(chosen.get()), Path(output.get()), exe.get() or None, extra.get())
        busy = True
        report = None
        for obj in [*controls, show]:
            obj.configure(state="disabled")
        status.set("正在校验输入…")
        result_label.configure(fg=weak)
        bar.configure(mode="indeterminate", value=0)
        bar.start(14)
        threading.Thread(target=process, args=(req, inbox.put), daemon=False).start()
        app.after(120, drain)

    def open_report():
        if report and report.is_file() and not report.is_symlink():
            try:
                if os.name == "nt":
                    os.startfile(report)
                elif not webbrowser.open(report.as_uri()):
                    raise OSError()
                return
            except (OSError, webbrowser.Error):
                pass
        messagebox.showinfo("请直接打开报告文件", str(report), parent=app)

    def close():
        if busy:
            messagebox.showinfo(
                "检查尚在进行", "请等待检查结束，工具会自行关闭它打开的副本。", parent=app
            )
        else:
            app.destroy()

    show = action(strip, "打开离线报告", open_report)
    show.grid(row=0, column=1, padx=(12, 0))
    start = action(strip, "开始检查", run, True)
    start.grid(row=0, column=0, sticky="e")
    controls.append(start)
    app.protocol("WM_DELETE_WINDOW", close)
    configure()
    app.mainloop()
