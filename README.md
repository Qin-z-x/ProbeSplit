# 断点罗盘 ProbeSplit

一块未装件的双层板，电源网络两头不通。沿线查过孔，还是先量另一对焊盘？[打开 BAT 样板](https://qin-z-x.github.io/ProbeSplit/#bat)，跟着图上的 ① 和 ② 量两笔。程序会告诉你还有几处解释得通，以及继续换表笔有没有用。

[试量三例](https://qin-z-x.github.io/ProbeSplit/)　·　[用自己的制版 ZIP](https://qin-z-x.github.io/ProbeSplit/contact.html#bat)　·　[对照 IPC 网表](https://qin-z-x.github.io/ProbeSplit/ipc.html#swap)　·　[2 分 10 秒演示](https://qin-z-x.github.io/ProbeSplit/video.html)　·　[离线下载](https://github.com/Qin-z-x/ProbeSplit/releases)　·　[验收表](plan/acceptance.md)

**跟着视频试量**　[哔哩哔哩观看](https://www.bilibili.com/video/BV1es2bzrEiA/) · [按章节播放](https://qin-z-x.github.io/ProbeSplit/video.html)。也可以双击源码里的 `docs/video.html`。00:14 看 STAR 接触复测，00:36 看 BAT 两笔同为断，01:04 换到加点版，01:25 加入裂纹反例，01:33 看 LOOP 第一笔冲突。点播放器下方的按钮，即可接着演示试量。也能直接[对照原板六对读数](https://qin-z-x.github.io/ProbeSplit/#demo-pairs)、[自己量第三笔](https://qin-z-x.github.io/ProbeSplit/#demo-ps1)，或[核对加点后仍然分不开的十对](https://qin-z-x.github.io/ProbeSplit/#demo-t2)。这些入口只带入样板的模拟读数。可撤销、改读数或重置，普通样板的进度单独保留。

**在嘉立创 EDA 里直接用**　[下载本地扩展](https://qin-z-x.github.io/ProbeSplit/ProbeSplit.eext) · [查看源码、实机画面和复验步骤](extension/README.md)。专业版 4.1.148 的「高级 → 扩展管理器」导入后，打开 PCB，再选「高级 → 断点罗盘」。可从当前图选下一对焊盘，也能用存档 IPC 网表核对出图。全离线实测了读板和文件核对，扩展无需外部交互权限。

## 三个可运行的测试案例

**免安装试用**　点表里的案例，按「模拟一笔」依次读数。下载源码后也可以直接双击 `docs/index.html`。程序只在本机计算，不需要注册、模型密钥或嘉立创 EDA 账号。

| 案例和命令 | 输入 | 预期结果与反例 |
| --- | --- | --- |
| [STAR · 三支路](https://qin-z-x.github.io/ProbeSplit/#star)　`python -m tools.three star` | A1.1–B1.1 断，A1.1–C1.1 通 | 右臂 T03，同时提醒复核 B1 接触。第二笔改成断，改查左臂 T01 和 A1 接触。 |
| [BAT · 跨层供电](https://qin-z-x.github.io/ProbeSplit/#bat)　`python -m tools.three bat` | C2.1–J2.1 断，U1.3–JP1.1 断。切换到加点版，再量 C2.1–@PS1 | 主干 T 和过孔 V 在原板六对上相同。加点版第三笔断查 T，通查 V。点「加入裂纹假设 T2」，孔前裂纹和 V 在十对上仍相同。 |
| [LOOP · 并联回路](https://qin-z-x.github.io/ProbeSplit/#loop)　`python -m tools.three loop` | A3.1–B3.1 通。撤销后输入断 | 通仍保留 OK、T01、T02 三种解释。断则报第 1 笔冲突，停止定位。 |

**从几何重建**　下载并解压本仓库，在含 `pyproject.toml` 的根目录使用 Python 3.11 以上版本，建议先启用空虚拟环境。

```bash
python -m pip install .
python -m tools.three
```

**复算网页数据**　装有 Node.js 20 以上版本时，运行 `node tools/three.cjs` 即可，零依赖。两条路径都应输出三行 `PASS` 和 `3/3 passed`，任一预期不符会以非零状态退出。追加 `--json` 可以比对九组输入、剩余候选和冲突行。[Python 源码](tools/three.py) · [网页复算](tools/three.cjs) · [原始样板](examples)

只讨论断电、未装件、无外接通路的裸板。例子使用嘉立创 EDA 工程文件和模拟读数，未做实物电测。**唯一候选**表示在当前建模的故障中仅有一种解释，不能推断断口的精确坐标。开发与解说使用 AI 辅助，诊断无需联网。

#嘉立创EDA AI生态热身赛

## 六对都量完了，第七笔量哪儿？

[![六对都量完了，第七笔量哪儿？A–B 和 C–D 通，其余四对断。点图重读 B39，选下一对。](docs/blind-plate.png)](https://qin-z-x.github.io/ProbeSplit/blind.html#B39.both.AB-AC-AD-BC-BD-CD)

点图就从第七笔开始。左段、中段、右段和过孔，四种情况都能解释这六笔。试试 A–F。读到通以后，剩下的两种情况你会怎么分？

[看 43 秒铜图回放，试把八笔删到两笔](https://qin-z-x.github.io/ProbeSplit/six.html)　·　[允许跨面](https://qin-z-x.github.io/ProbeSplit/blind.html#B39.both.AC-FG)　·　[改成只能碰顶面](https://qin-z-x.github.io/ProbeSplit/blind.html#B39.top.FG)　·　[故意记反一笔](https://qin-z-x.github.io/ProbeSplit/blind.html#repeat)　·　[查看 44 份原生对照](plan/blind.md)

<details>
<summary>做完再看，哪两笔能解释这次结果？</summary>

B39 上量 A–C 得到断，F–G 也断，只有右段符合这两笔。删掉第一笔，短支线也说得通。删掉第二笔，左段、中段和过孔又都回来了。数字来自这块板的六种文件对照。看过读数后能留下两笔，事前要让六种情况都能分开，最坏至少要三笔。

再看 [B44](https://qin-z-x.github.io/ProbeSplit/blind.html#B44)。支线断开与完好板上 G 点一直没接触好，21 个焊盘对全部同读数。在同一条件下把这张表量得再长，也需要另查接触或另找证据。

</details>

## 制版包自己能对上，为什么还要存一份网表？

[在样板上点 B1–A2](https://qin-z-x.github.io/ProbeSplit/ipc.html#swap)。两版都断。换成 B1–C1，设计要通，飞针表和铜图却都说断。新旧版本各自的原理图、PCB 都通过检查，用错版才会看到这一对差异。

在「最少标几个点」里试 A2 和 B1。它们能覆盖全部十对差异。[把四点分为两对](https://qin-z-x.github.io/ProbeSplit/ipc.html#fork)再试一次，就会出现两组并列答案。拿自己的板试时，保留确认过的设计导出的 `.356a`，再选待查制版 ZIP。另有存档 ZIP 时可以查[少铜仍通](https://qin-z-x.github.io/ProbeSplit/ipc.html#loop)。

[下载离线核对页](https://github.com/Qin-z-x/ProbeSplit/releases/latest/download/ProbeSplit-ipc.html)　·　[五组对照命令和预期结果](plan/ipc.md)　·　[下载源码及样例](https://github.com/Qin-z-x/ProbeSplit)　·　[复查原始数据](evidence/ipc.json)

## 手上有一块板，从哪里开始

**三次都碰 A1，三次都断。** [试量第四笔](https://qin-z-x.github.io/ProbeSplit/contact.html#fourth)。前面三次都用了 A1。再量 A1 和 X1，看看能否排除 A1 没接触好。[换到 J2 底面](https://qin-z-x.github.io/ProbeSplit/contact.html#touch)则是另一种结果。若还是断，两种解释就算量遍这张网的 13 种板面组合也分不开。[复测方法及续测记录](plan/touch.md)

| 有什么 | 从哪儿开始 | 能检查什么 |
|---|---|---|
| 只有浏览器 | [交互诊断台](https://qin-z-x.github.io/ProbeSplit/) 或 [下载盲测单页](https://github.com/Qin-z-x/ProbeSplit/releases/latest/download/ProbeSplit-blind.html) | 用公开样板试通断、矛盾复测与测试点改版 |
| 存档 IPC-D-356A 和制版 ZIP | [出图核对](https://qin-z-x.github.io/ProbeSplit/ipc.html) 或 Windows 菜单 19 | 看各焊盘对的三份预测、最小复核方案和并列解。可再选存档 ZIP 对比铜图 |
| 一份双层制版 ZIP | [先查端点和铜图](https://qin-z-x.github.io/ProbeSplit/inspect.html#K04)，再看[哪里能落针](https://qin-z-x.github.io/ProbeSplit/contact.html#bat) | 在浏览器本地核对铜区、阻焊、孔边与可测位置 |
| 已核实的完好版和一份待查副本 | [制版包开路台](https://qin-z-x.github.io/ProbeSplit/open.html) | 用实际制版图逐笔复算，比较不同选点的得失 |
| 已保存的本地 `.eprj3` 工程 | [Windows 菜单 17 或 bench 命令](plan/bench.md) | 在副本上核对设计和制版图，生成只留在本机的落针页 |
| 有上一轮落针记录 | 先打开同一份制版文件或样板，选「从记录继续」 | 核对新版 JSON 的文件摘要、落点、读数与复测。旧版记录只可查阅 |

如果习惯先看两张铜图，可以读立创上的[《3 组、10 对导通都没变，PCB 怎么还接错了？》](https://oshwhub.com/article/article_xfiyqxnx)。用公开样板号就能交流，不用上传自己的工程。

样板均由文件复算，未做实物电测。适用范围限于未装件、无电、无外接通路的双层裸板和已支持的几何子集。开发与解说制作使用 AI 辅助，诊断在本地运行，无需模型密钥。个人报告含板图，请勿公开。

**试出不一样的结果？** 在盲测页点「复制本题」，[用一条公开样题链接指出分歧](https://github.com/Qin-z-x/ProbeSplit/issues/new?template=blind.md)。只要说清哪一笔和预期不同就能重放。请勿附上自己的工程、截图或个人信息。

工具生态赛道 · [嘉立创 EDA AI 驱动硬件开发工具生态热身赛](https://oshwhub.com/activities/ai-hardware-tool-ecosystem) · [立项原文](plan/proposal.md) · [工程样板](examples/SplitLab) · [复验步骤](plan/verification.md)

<details>
<summary>更多可直接试的例子 · 补测、缺铜、八对短接、九焊盘错接和工位测量</summary>

## [两笔都通，能判好板吗？](https://qin-z-x.github.io/ProbeSplit/contact.html#bat)

555 样板的电池网上，C2_1 到 JP1_1、C2_1 到 U1_3 都通。还有一种可能，接头 J2 那一路断了。放大 J2 的焊环，0.30 mm 的接触圆加上偏移和预留，两边都挤不下。点 **「保留 2 笔，模拟补一笔」**，换成 0.20 mm 看第三笔。

换个例子，铜和钻孔都不动，[只缩小 A2 的开窗](https://qin-z-x.github.io/ProbeSplit/contact.html#mask)，6 组就变成 4 组。再试[双路径](https://qin-z-x.github.io/ProbeSplit/contact.html#loop)，看看为什么换细也没用。

[下载落针单页](https://github.com/Qin-z-x/ProbeSplit/releases/latest/download/ProbeSplit-contact.html)　·　[几何条件与复算](plan/contact.md)　·　[反馈一条公开样板上的读数](https://github.com/Qin-z-x/ProbeSplit/issues/new?template=contact.md)。浏览器本地计算。示例来自制版图与单开路模拟，未做实物电测。项目使用 AI 辅助开发。

## [三笔指向同一条支路，断口还差多远？](https://qin-z-x.github.io/ProbeSplit/open.html)

拿 K01 当原版，按图在 K02 上依次读出断、通、断。最后只剩 T02。把两张铜图放大，标记下面居然还有铜。缺的那一截长 0.508 mm，中点在标记上方 **279.4 µm**。[直接看两张图](https://qin-z-x.github.io/ProbeSplit/open.html#offset)

[看 38 秒复盘，试五种第二笔](https://qin-z-x.github.io/ProbeSplit/arm.html)。A2 和 B2 读到断，或是 B2 和 C2 读到通，都能[提前一笔圈出 T02](https://qin-z-x.github.io/ProbeSplit/open.html#two)。代价是 T03 和 V01 都要晚一笔。再看[环路的漏测](https://qin-z-x.github.io/ProbeSplit/open.html#loop)和[555 板上多测四笔的反例](https://qin-z-x.github.io/ProbeSplit/open.html#cost)。

**用自己的板**　[下载这一页](https://github.com/Qin-z-x/ProbeSplit/releases/latest/download/ProbeSplit-open.html)，双击后选「用我的 ZIP」。只给一份已核对的原版，可以手录或模拟。另给一份待查副本，可以逐笔读铜图。文件留在浏览器。支持专业版双层导出子集，不能从端点通断推出裂口坐标。样例均由文件计算，未做实物电测。[输入范围和逐项复算](plan/open.md)　·　[只用公开样板反馈](https://github.com/Qin-z-x/ProbeSplit/issues/new?template=open.md)

## [只测八对，敢换掉最近的一对吗？](https://qin-z-x.github.io/ProbeSplit/eight.html)

555 样板的 105 对网里，GND 和 RED 挨得最近，只差 169 µm。量完最近的八对，能发现 102 次可判定模拟短接中的 50 次。如果换掉第一对，改查排第九的 BAT 和 GND，另外七笔不动，会多发现还是少发现？

[先猜一次](https://qin-z-x.github.io/ProbeSplit/eight.html)　·　[直接看换笔的代价](https://qin-z-x.github.io/ProbeSplit/eight.html#swap)　·　[看第九题的 80 对端点](https://qin-z-x.github.io/ProbeSplit/inspect.html#Pulse-miss)　·　[上限怎么证](plan/eight.md)

<details>
<summary>展开答案。为什么发现了短接，还得多量一笔？</summary>

从 50 次变成 58 次。新发现 9 次，另漏掉原来能看到的第 1 题。更麻烦的是，新增的 9 次读数完全相同。展开图下的「第九笔查哪里」，试试怎么把它们分成两组。

同一题库里八笔最多能发现 71 次。如果只合并指定的两张网，不再画可能穿过其他网的直线，任意八对就都只能发现 105 种变化中的 8 种。这是同一份文件上的软件试验，未做实物电测。

</details>

## 飞针表和铜图都同意，就能放心了吗？

打开 [K03X](https://qin-z-x.github.io/ProbeSplit/inspect.html#K03X-single)。先只看这一包，36 对通断全部相符。再点 **对照 K01**，同一份铜图立刻多出 12 对意外导通。这个合成反例把 4 个焊盘的网名一起改了，恰好掩盖了一条跨网连线。

**试自己的板**　用浏览器打开 `docs/inspect.html`，可以断网。点「打开本机 ZIP」，选择原始双层制版包，可另选一份确认过的原版。无需安装运行时，文件在本机计算。只支持限定的直线、实心焊盘、矩形板框和金属化孔，遇到铺铜、内层等会停下。只查文件，未做实物电测。

[文件范围、来源和复算命令](plan/fab.md)　·　[独立核对 5,196 对端点](evidence/fab.json)　·　[只用公开样例反馈一次操作](https://github.com/Qin-z-x/ProbeSplit/issues/new?template=fab.md)

| 手边有什么 | 可以先做什么 |
| --- | --- |
| 只有制版 ZIP | [查看 K05 的缺口](https://qin-z-x.github.io/ProbeSplit/inspect.html#K05)。定位后切换两版，看为什么通断相同也会少铜 |
| 怀疑两张网短接 | [切到间距图](https://qin-z-x.github.io/ProbeSplit/inspect.html#Pulse-gap)，选两个网名，查看可信原版上哪一面、哪两处铜边最近 |
| 有设计快照 | 用 [audit](plan/audit.md) 将设计和制造图独立对照，计算净铜变化范围 |
| 准备拿表测 | [核对整板](https://qin-z-x.github.io/ProbeSplit/netcheck.html#K04)，或[试一遍双表笔换位](https://qin-z-x.github.io/ProbeSplit/move.html#T13) |
| 已发现某网开路 | [打开诊断台](https://qin-z-x.github.io/ProbeSplit/)，在 BAT 原板上连续选两次断，再试 PS1 能否把两处故障分开 |

## [九个焊盘，最少测几笔？](https://qin-z-x.github.io/ProbeSplit/netcheck.html)

1. 打开 K04，点 **读完整表**。九笔里第 3 笔应通却断，第 7 笔应断却通。点任一条就能看到两支表笔的位置。
2. [试删第 3 笔](https://qin-z-x.github.io/ProbeSplit/netcheck.html#drop-9-3)。A2 单独断开，剩下八笔看起来全对。
3. 换一块有开路的 K02，故意把 A2–B2 的断记成通。[九笔表漏掉了](https://qin-z-x.github.io/ProbeSplit/netcheck.html#K02-9-9-r3)，[23 笔表仍能发现异常](https://qin-z-x.github.io/ProbeSplit/netcheck.html#K02-23-23-r4)。同一处开路、同一处记反，还能信哪条记录？

v0.9 比较的是端点分组。九笔表要求每笔准确，23 笔表允许整张表至多记反一笔。两者都要求通断关系稳定且可传递。只用这两张表看不出所有并联支路缺铜。演示使用工程文件复算和软件模拟，未做实物电测。

**[笔数推导、命令和复算记录](plan/netcheck.md)　·　[Windows 菜单 11 / 12](plan/windows.md)　·　[报告样例中遇到的问题](https://github.com/Qin-z-x/ProbeSplit/issues/new?template=netcheck.md)**

[![九焊盘挑战。设计和制造图都有十对导通，能看出哪里接错了吗？](docs/pair.jpg)](https://qin-z-x.github.io/ProbeSplit/check.html)

**[点两个焊盘，试试这道题](https://qin-z-x.github.io/ProbeSplit/check.html)**　九个焊盘，三条网，十对导通。两份文件的总数完全相同，A2 却换了一条网。先查 A2–B2，再查 A2–B1，就能看到一对该通未通，另一对意外连通。再试 K05，看环路断了一边时为什么所有端点的读数都没变。

把设计快照和单独导出的双层制版 ZIP 交给工具，它会列出通断有变化的端点对，并在顶底铜图上框出差异。[三张图看懂这道题](https://qin-z-x.github.io/ProbeSplit/case.html)　·　[八份原生实验与适用范围](plan/audit.md)　·　[带源码的复现包](https://qin-z-x.github.io/ProbeSplit/ProbeSplit-lab.zip)

## 第二笔，哪支表笔不用挪？

[试试 20 个 GND 测点的工位页](https://qin-z-x.github.io/ProbeSplit/move.html#T13)，连续点四次“模拟读一笔”。第一笔断，A 笔留在 D2.1，B 笔移到 C3.2。走完再换[同板另一处断点](https://qin-z-x.github.io/ProbeSplit/move.html#T02)，看看为什么这次反而多落一针。Windows 菜单 9 打开样例，10 选自己的快照。

**[看 35 秒短片，点一行定格一笔](https://qin-z-x.github.io/ProbeSplit/watch.html)**　·　[逐笔记录与全部结果](plan/motion.md)　·　[测一下跨面限制](https://qin-z-x.github.io/ProbeSplit/move.html#LINK)　·　[反馈实际试用](https://github.com/Qin-z-x/ProbeSplit/issues/new?template=motion.md)

</details>

<details>
<summary>原版操作视频与训练题 · 新增测试点、误读、冲突和十六区练习板</summary>

[![播放演示视频。用 Pulse555B 的 BAT 线路解释两种故障为何得到相同的读数。](docs/poster.jpg)](https://qin-z-x.github.io/ProbeSplit/walkthrough.html)

**[三次读数，找出一个反例 →](https://qin-z-x.github.io/ProbeSplit/#lab-M17)**　点三次“读取通断”，留意第二笔和第三笔之间的变化，再揭晓制造图。也可先看 [17 秒互动题《第三笔》](https://qin-z-x.github.io/ProbeSplit/walkthrough.html#third)。28 份样本取自嘉立创 EDA 逐份重新导出的工程副本。程序每次只接收所选一对的读数。读数来自文件几何复算，未做实物电测。

想把这些题放到工位上？打开[十六区练习板](https://qin-z-x.github.io/ProbeSplit/practice.html#z14)，在第 14 区读一笔，再看新增的 E 点。点“整板定位”可翻面找点，点“揭晓铜层”可核对断口。支持手工记录、打印定位卡与离线导出。[工程和检查方法](plan/practice.md)涵盖 76 个接触点、2,850 对组合，未制板或电测。

## 用一分钟做一次反证

1. 打开[自由诊断](https://qin-z-x.github.io/ProbeSplit/#case-0)，选择 **BAT · 四点原板**。保持推荐探针，先后点两次**断**。如果不能联网，可下载本仓库后双击 `docs/index.html`。视频在 `docs/ProbeSplit.mp4`。
2. 只剩主干 T 和过孔 V。点**验证与说明**，两种假设的六位指纹都是 `100001`。换顺序或重复测量也无法分开。
3. 点**测试点优化 → 带入原板读数**。在工程副本上增加 PS1 后，测 C2.1 与 @PS1，断指向 T，通指向 V。试着先给同一对录入断，再录入通。应提示复测第 3、4 条。撤销两次即可换一个结果。
4. 选择 **BAT · 新增反例 T2**，点**运行**。现在多考虑一处位于 PS1 和过孔之间的裂纹，T2 与 V 又无法区分。也可在[试量页](https://qin-z-x.github.io/ProbeSplit/#bat)把第三笔改成通，点「加入裂纹假设 T2」，看 V 和 T2 两列是否完全相同。

以上是**软件模拟**，界面支持禁测、跳过、撤销、导入和导出。[更多操作和记录回放](plan/workbench.md)

还想试更大的网络？切换到 **GND · 20 个原测点**，模拟 T25 后查看“测试点优化”。限定只能加在顶层，再放宽板面并增加预算。为什么最多能加四个却只选了三个？[核对三点收益和一次被拦下的钢网](plan/ground.md)

本地双击 `docs/walkthrough.html` 可播放原版主视频、切换章节和回答《第三笔》。离线时可通过页面里的入口跳到本地实验。主视频使用 [v0.1.0 版](https://github.com/Qin-z-x/ProbeSplit/releases/tag/v0.1.0)的工程输入和统计，保留当时的 19 组案例。后续加入 GND 原板、底层三点改版和交互约束选择器，下面列出当前版本的复算结果。

## 刻意记错第一笔，会发生什么

换到 **STAR · 三支路**，选择模拟故障 **OK · 无故障**，勾选**首笔故意记反**，先不要勾选复核。点运行，前两笔会让普通模式选错 T03。打开**一次误读复核**，不需要重新运行。原始记录保留，候选变为 OK、T01、T03。按新建议连续输入两次“通”，应只剩 OK 并提示复查第 1 条。

复核允许整轮最多一条记录有误。它会多测几次，仍然不能保证持续接触不良时的结果。可查看[对照实验和复测上限](plan/misreads.md)。

## 两笔都断，只剩的候选可靠吗？

选择 **STAR · 三支路**，在普通模式下连续输入两次**断**。清单内只剩 A 臂 T01。此时端点核对显示只知道 2/3 对，建议补测 B1.1 与 C1.1。

1. 第三次选**通**，通断表核齐。若第三次也选**断**，三条记录合起来与全部单开路假设冲突。
2. 在原生 SplitLab 副本 M17 中，实际移除了两条支路。制造图中三对都断，正好重现第二种情况。另一个副本 M20 同时去掉主干和过孔，却与只去掉其中一处的六对读数一模一样。

[为何补测这些端点](plan/witness.md) · [20 份制造输入](examples/omissions) · [逐步核对](evidence/omissions.json)

## 在相同位置留一道缺口，加点前后有什么不同？

进入**缺铜实验**，按推荐读取到可以揭晓。也可自选测量顺序或撤销。实验记录不会改变诊断台的记录。

1. [P02 四点原板](https://qin-z-x.github.io/ProbeSplit/#lab-P02)有一道 0.508 mm 的断口。量齐六对，T03、V01、T06 仍然同组。
2. [P06 五点改版](https://qin-z-x.github.io/ProbeSplit/#lab-P06)保留同一道断口。新增的 PS1 与 A2.1 不通，清单里只剩 T03。
3. [P08 把断口移到 PS1 下游](https://qin-z-x.github.io/ProbeSplit/#lab-P08)。这次又分不清 T06 和过孔失联 V01。对照 [P07](https://qin-z-x.github.io/ProbeSplit/#lab-P07)，它们的十位读数完全相同。

P 组两版都加入了下游 T06 这个候选，和诊断台中 LINK 的原始清单不同。[看重做步骤、原始文件和对照表](plan/native-lab.md)

</details>

## 安装

**Windows x64 快速选板**　从[发行页](https://github.com/Qin-z-x/ProbeSplit/releases)下载 `-Windows-x64.zip`，核对摘要后完整解压，双击 `Start-Windows.cmd`。第一次按提示输入 Y，单独下载并校验最多 27.3 MB 的官方运行文件。无需预装 Python。回车复算三网样板，输入 2 复算 555 全板，输入 3 选择自己的工程。原生输入还需另备带 CLI 的嘉立创 EDA 专业版。报告保存在 `win-local/reports`。[手工准备、离线使用与校验方法](plan/windows.md)

**命令行和开发环境**　仅体验样板无需安装。独立运行完整命令和复算证据需要 Python 3.11 及以上、NumPy 和 Shapely。请从仓库根目录运行。以下示例使用隔离环境，后面的命令都在激活环境后执行。

**Windows PowerShell**

```powershell
git clone https://github.com/Qin-z-x/ProbeSplit.git
Set-Location ProbeSplit
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install .
```

没有安装 Git 也可下载 [源代码 ZIP](https://github.com/Qin-z-x/ProbeSplit/archive/refs/heads/main.zip) 并解压。若系统限制激活脚本，跳过激活，将命令中的 `python` 直接替换为 `.\.venv\Scripts\python.exe`。不需要改系统策略。

**macOS 或 Linux 的快照模式**

```sh
git clone https://github.com/Qin-z-x/ProbeSplit.git
cd ProbeSplit
python3 -m venv .venv
. .venv/bin/activate
python -m pip install .
```

实际验证平台为 Windows x64，命令行使用 Python 3.13，便携版使用嵌入式 Python 3.14.11。桌面版 `desktop` 命令需要 Tk，便携版使用 Windows 文件选择器。浏览器脚本与 Python 互验还需要 Node.js。原生工程接入需要[嘉立创 EDA 专业版](https://lceda.cn/page/download)。在 4.1.140 和 4.1.148 上复查过同一原板与八份变体，[288 对端点关系一致](plan/audit.md#同样的八套输入换个客户端)。运行快照案例无须启动客户端或配置模型密钥。

## 可直接运行的案例

### 这两支表笔必须放在同一面，能确定断在哪里吗

```sh
python -m probesplit motion examples/splitlab.json -n LINK --access same --html Workbench.html
python -m probesplit motion examples/splitlab.json -n LINK --access both --truth V01
```

打开本地 Workbench.html，连续点两次“通”，保留 OK、T03 和 V01。第二条命令允许跨面，模拟 V01 时排除了 OK，仍保留 T03 和 V01。这是单开路模型的推演。生成的个人报告含板图，默认不联网。

### 先问一件事，拿到的制版图和设计还一致吗

```sh
python -m probesplit audit examples/splitlab.json examples/cross/K04 --html K04.html -o K04.json
```

这条指令应返回 1，表示发现差异。打开新生成的 K04.html，可切换设计图、制造图和差异区。换 K01 返回 0，表示在本次范围内未见差异。无法核对返回 2。Windows 便携版按 **7** 打开互动题，按 **8** 选择自己的设计快照和双层 ZIP。报告含真实网名和铜图，请留在有权限的环境中。

跨网连接与单网诊断分开处理。发现搭桥时先复查版本和铜图，排除外部路径后再考虑下列单开路模型。

以下命令互不依赖。open 表示断，closed 表示通，skip 表示暂不测。每个案例都能输入不同读数或改变限制。

### 1　从三支路中找出故障

```sh
python -m probesplit diagnose examples/splitlab.json -n STAR --read A1.1 B1.1 open --read A1.1 C1.1 closed
```

预期仅剩 T03，即 B1 右支路。把第二次也改成 open，候选改为 A1 左支路 T01。[原生缺线试验](plan/coupon.md)

### 2　判断何时应该停止测量

```sh
python -m probesplit diagnose examples/pulse.json -n BAT --sites examples/bat.sites.json --read C2.1 J2.1 open --read U1.3 JP1.1 open
```

预期报告 6 个可辨类别、能区分 20/21 对假设，候选为 T / V。固定清单只指定位置和顺序，通断由程序计算。[手算与原理](plan/solver.md)

### 3　并联回路导通，仍然无法排除断线

```sh
python -m probesplit diagnose examples/splitlab.json -n LOOP --read A3.1 B3.1 closed
```

预期 OK、T01、T02 三者同组。任一支路单独开路后仍有另一条路径。把 closed 改成 open 则出现模型无法解释的读数。

### 4　找出互相矛盾的读数

```sh
python -m probesplit diagnose examples/splitlab.json -n STAR --read A1.1 B1.1 closed --read B1.1 C1.1 closed --read A1.1 C1.1 open
```

预期没有一致候选，指出第 1、2、3 条需要一起复测。追加 `--undo` 可撤销最后一步。程序不会猜测哪条读数错了。

### 5　设计新测点，改变允许落针的板面

```sh
python -m probesplit plan examples/pulse.json -n BAT --sites examples/bat.sites.json
python -m probesplit plan examples/pulse.json -n BAT --sites examples/bat.sites.json --side bottom
python -m probesplit compare examples/pulse.json examples/pulse-ps1.json -n BAT --sites examples/bat.sites.json
```

第一条在顶层推荐 PS1，中心约为 (11.4020, 19.0244) mm。第二条限定底面，当前采样无正收益。第三条从实际改版快照复查，原 60 个焊盘和六列通断均保留，七个假设可区分 21/21 对。[改版与制造验证](plan/revision.md)

### 6　同名槽孔与多点收益

```sh
python -m probesplit plan examples/pulse.json -n GND --budget 4
python -m probesplit plan examples/pulse.json -n GND --budget 4 --side top
python -m probesplit compare examples/pulse.json examples/pulse-ground.json -n GND --budget 4
python -m tools.recheck_stencil
```

前三条分别应得到 **三个底层点、顶层无正收益、473/496 提升到 483/496**。原板有 20 个可测端点，增加三个点后原有的 190 列读数不变。最后一条检查三个合格改版和一次拒收。被拒的副本虽然 DRC、飞线都是 0，仍然给三处测点留下了锡膏开口。[查看实情与范围](plan/ground.md)

### 7　原样保留记录，允许一条误读

```sh
python -m probesplit diagnose examples/splitlab.json -n STAR --allow-one-error --read A1.1 B1.1 open --read A1.1 C1.1 closed
python -m probesplit diagnose examples/splitlab.json -n STAR --allow-one-error --read A1.1 B1.1 open --read A1.1 C1.1 closed --read B1.1 C1.1 closed --read A1.1 B1.1 closed
```

第一条命令与例 1 输入相同。T03 完全吻合，OK 只与第一条不符，T01 只与第二条不符。应建议测 B1.1 和 C1.1。第二条命令追加两次“通”，只剩 OK。若关闭复核，完整的四次读数里第 1、4 条直接矛盾。

### 8　避开空心槽孔，看看表笔落在哪一面

```bash
python -m probesplit tips examples/pulse-ground.json -n GND --artwork examples/cam/pulse-ground
```

预期 23 个端点有 28 个经制造文件核对的落针区。J1.7~1 的建议坐标是 (3.6742, 1.5826) mm，两面都能避开槽孔。@PS1 只在底层。网页选 **GND · 增加 3 个底层点**，选这两个端点，展开**落针位置**，可翻板、放大及保存落针卡。把第一支改为 C1.2 会提示需要双面接触。[几何条件与原始记录](plan/landings.md)

## 从自己的工程生成报告

若想直接看落针位置，先保存并关闭本地目录工程，确认允许官方客户端打开副本。安装好带 CLI 的专业版后，用一条命令试自绘样板。

```sh
python -m probesplit bench examples/SplitLab/SplitLab.eprj3 --scratch out/temp -o out/contact-private.html
```

应核对 9 个端点的 36 对通断和 9 处开窗，生成一个新 HTML。该页含工程信息，避免分享。若需要完整网络清单、原始导出或改版验证，继续用下面的整板入口。[工程直出原理、拒绝条件与核对方法](plan/bench.md)

```sh
python -m probesplit desktop
```

在窗口中选择已保存、关闭的本地 .eprj3 目录工程索引或本工具的 JSON 快照。仅打开可信文件。选择原工程之外的报告位置，必要时指定官方客户端。点击**开始检查**，完成后点**打开离线报告**。

偏好命令行时可以先用自绘 SplitLab 验证整板读取，再在另一个副本加点。每次都要使用新输出目录。首次打开或导出可能需要几分钟。

```sh
python -m probesplit scan examples/SplitLab/SplitLab.eprj3 --dest out/lab --scratch out/temp --export-cam --copper
python -m probesplit eco examples/SplitLab/SplitLab.eprj3 -n LINK --dest out/eco --scratch out/temp
```

预期第一条生成 `out/lab/index.html`、板卡快照、网络清单和制造包。STAR、LINK、LOOP 三网均可检查。第二条仅在新副本中写入测试焊盘，保存、重开并复查，通过后生成 `out/eco/verified.json`。如果找不到客户端，可在命令后添加 `--cli "客户端可执行文件的完整路径"`。

[读取与一致性检查](plan/capture.md) · [整板检查与未判定原因](plan/survey.md) · [从光绘、钻孔和飞针表独立复算](plan/cam.md)

## 怎样验证结果

```sh
python -m tools.verify --require-web
```

Windows 安装好依赖后也能双击 `verify.cmd`。没有 Node.js 时去掉 `--require-web`，工具会明确标出跳过的项目。[一键验收与统计口径](plan/verification.md) · [机器可读证据](evidence/portable.json)

| 问题 | 核对证据 | 本次观察 |
|---|---|---|
| 多留一个点能分开什么 | [八种布局](evidence/blind.json) · [逐对读数](evidence/blind-readings.json) | 44 份制版对照，2,231 对端点。四个原端点区分两组，加 E、F、G 后五个共同条件全部分开。另测新增支线故障 |
| 浏览器读 ZIP 能否重现文件结果 | [端点和铜区坐标核对](evidence/fab.json) | 18 份原生导出的保留成员，5,196 对与独立 Python 核对一致，24 个坐标在相应净铜增减区内。含同板不同导出版本，另有合成反例不计入 |
| 能落针的位置够不够定位 | [落针与补测复算](evidence/contact.json) | 18 份导出的 288 个焊盘面。只对通过正常板检查的 8 份建树，四种板面限制 × 四个接触直径。45 条路径在保留读数、减小直径后还能分辨更多情况 |
| 只有制版包时能查到哪一步 | [开路台逐网复算](evidence/zipopen.json) | 18 份中 8 份可建立原版模型。剔除版本重复项后共 50 个网、299 种假设。相对固序跳过无效笔，动态推荐 96 种少测，165 种持平，38 种多测 |
| 限定间距会漏掉哪些跨接 | [间距与搭桥逐条记录](evidence/gaps.json) | 8 份可排序输入、474 对网。在同一块 555 板上单独模拟 105 次，3 次拒绝判定。两种八对名单共同漏掉 33 次。未实测 |
| 改版是否实际落盘 | [Pulse](evidence/pulse-verified.json) · [SplitLab](evidence/splitlab-verified.json) · [GND](evidence/pulse-ground-verified.json) | 三次改版共新增 5 个 TEST 焊盘，DRC 与飞线为 0。铜径 0.8 mm、阻焊开窗 0.9 mm，锡膏图形不覆盖测点 |
| 原厂能否发现缺铜 | [四个原生缺陷副本](evidence/native) | 删去 STAR 一臂、LINK 主干或过孔各出现 1 条飞线。删去 LOOP 下支路仍为 0 |
| 自适应策略能少测几次 | [七个等权假设，同一改版板卡](plan/revision.md) | 新版 BAT 按名称固定顺序平均 3.5714 次，跳过无信息项 3 次，自适应 2.8571 次，最坏依次为 4、4、3 |
| 正确读数是否排除了真实假设 | [独立删边与缩线重算](probesplit/reference.py) | 21 组模型中的 166 项假设，三种策略合计 2,442 步均保留真值，错误唯一定位 0 次 |
| 若中途记反一笔 | [普通模式](evidence/strict-flips.json) · [复核](evidence/rechecks.json) | 刻意注错 504 条路径，其中 409 条先得到错误的唯一结论。在原记录上复核，追加 2–5 次正确读数，504 条均恢复到包含真值的原分组 |
| 生产数据能否重现指纹 | [双分辨率复算](evidence/cam-check.json) | 14,901 位分别按 20 与 10 微米重算，29,802 位比对相符 |
| 落针位置是否避开孔和阻焊 | [逐面核对](evidence/landings.json) | 五个工程版次总计核对 200 个焊盘的 224 个接触面。三个版次的 U2.7 均无布线网络，跳过 |
| 多处断开会怎样 | [端点核对和反例](evidence/partitions.json) | 图模型枚举 1,168 组双断边。1,097 组在补测时暴露矛盾，另 71 组即使逐对测量也和清单中某一分组同表 |
| 能否复核制造缺陷样本 | [按制造输入重放](tools/omission_score.py) | 20 份原生导出有 720 对焊盘。15 个单缺陷中 7 个唯一、2 个同组、6 个被并联路径掩盖。四个双缺陷中三个显露矛盾 |
| 加点前后的缺陷能否直接比较 | [成对制造输入](evidence/pairs.json) | 四种条件各做两个版次，共 324 对。4 × 36 = 144 对原有焊盘的关系均不变 |
| 同一块板上各区是否独立 | [练习板光绘复算](evidence/practice.json) · [记录页](docs/practice.html) | 2,702 对跨区端点全部断开。80 对区内诊断端点与各自原图相符，20 对辅助接触点按设计相通 |
| 两种实现是否一致 | [网页决策互验](tools/check_web.py) | 21 个演示模型和一个合成链图共 7,820 次判断一致，其中 3,131 次开启误读复核，2,480 次检验端点补测 |
| 选择不同的测量顺序会怎样 | [逐个测量集合核对](tools/check_lab.cjs) | 28 份样本覆盖 4,681 个可达读数集合、16,453 条追加读数路径。每个停止状态都与完整读数表给出的候选一致 |

这些是固定输入下的模拟和文件验证，未进行实物电测。它们没有给出现场准确率，也不能用来保证任意断点都能定位。更换目标、测点或故障清单后应重新比较。

## 使用边界与反馈

- 仅适用于断电、未装件、无外接路径的双层裸板。通断按理想二值处理，假定最多一条走线在指定截面开路，或一个贯通过孔层间失联。短路、高阻、间歇故障和多处同时开路不在定位范围内。
- 自动采样不覆盖连续空间中的所有位置。探针接触、工艺间距、净距、阻焊与机械可达性需独立检查。测点收益指指定假设下能新增区分的故障对数。工具不能替代生产测试。
- 不支持的铜结构、孔型或无法核对的网络给出原因。Pulse 上 14 个命名网络都能分析，仍有四段 GND 短线没有找到安全截面。显著偏心孔、旋转槽孔或大面积覆铜不在支持范围。报告含整板布局，请按工程权限保管。
- 欢迎按[复测任务](CONTRIBUTING.md)试用，在 [Issues](https://github.com/Qin-z-x/ProbeSplit/issues/new?template=reproduction.md) 提交最小可公开样例、版本、操作和预期。不要上传私有板图、密钥或个人联系方式。

[最初立项目标](plan/proposal.md) · [验收表](plan/acceptance.md) · [开发记录](https://github.com/Qin-z-x/ProbeSplit/commits/main/)

项目于 2026-12-26 新建。开发和文档使用 Codex 辅助，视频采用合成中文解说。诊断、测试点规划及验证均在本地按确定性规则运行，未接入在线推理模型。原创程序采用 [MIT](LICENSE) 许可证。官方 EDA 客户端、商业器件库和第三方依赖不随本仓库分发。
