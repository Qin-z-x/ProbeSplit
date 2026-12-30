# 手上这份制版包，和留档的设计相符吗？

[直接试](https://qin-z-x.github.io/ProbeSplit/ipc.html#swap)　·　[离线单页](../docs/ipc.html)　·　[可编辑的对照工程](../examples/ipc/README.md)　·　[逐组复算记录](../evidence/ipc.json)

先点 **B1–A2**。两版的结果都是断。现在把第二支表笔换到 **C1**。存档网表第 19、20 行把 B1 和 C1 放在同一组，待查制版包里却不相通。保留 C1，把另一点换成 A2，关系正好反过来。

这三笔都是文件给出的预测。图上的颜色来自真实导出的两层正片和钻孔，未做实物电测。仅凭“现场测到断”无法排除接触不良、板上另有断点或拿了第三个版本。

## 为什么要把资料分开留

如果供应方从收到的制版资料里生成测试网络，一块板有可能准确复现了一份拿错的文件。Jack Olson 在 [Understanding Your PCB Netlist File](https://resources.altium.com/p/understanding-your-pcb-netlist?external_link=true) 里讨论了这个问题。这里把它缩成一次交接。

1. 确认设计时，按[嘉立创 EDA 导出指南](https://prodocs.lceda.cn/cn/pcb/export-ipcd356a/)在 PCB 界面选择「导出 → IPC-D-356A」。把网表和当时的制版包分开存档，保留设计来源。若从错版一起导出两份资料，本工具可能无法发现问题。
2. 在 [出图核对页](https://qin-z-x.github.io/ProbeSplit/ipc.html)选「核对自己的文件」，放入存档 `.356a` 和待查 ZIP，按「在本机核对」。无需登录、解压、安装客户端或使用模型。Windows 便携版也可以从第 19 项进入。
3. 若还想知道哪处有铜区变化，补选存档 ZIP。程序会先核对它与存档网表的关系。如果完全重复选了同一 ZIP、存档本身有飞线提示、分组不符或配准失败，先解决这些问题。
4. 把两个焊盘分别选进框中，或点击铜图标签。可切换「存档铜图」与「待查铜图」。三行预测的参照始终为存档网表、待查包内飞针分组、待查铜图。只有两份 ZIP 都在时才显示两张铜图。不会从网表猜走线路径。
5. 点差异对回到板图，按原始行号回查。导出 JSON 会写入网名、分组、坐标和输入 SHA-256。请按工程权限保存。交流时只用内置样例和选点顺序。

| 观察 | 怎么继续 |
| --- | --- |
| [网表和铜图不同，包内相符](https://qin-z-x.github.io/ProbeSplit/ipc.html#swap) | 查批次和版本。单看一份 ZIP 无法分辨是存档选错还是送来的包错了 |
| [同一 ZIP 换回同版网表](https://qin-z-x.github.io/ProbeSplit/ipc.html#same) | 十对差异全部消失。只能说明核对的关系一致 |
| [网名全部变化](https://qin-z-x.github.io/ProbeSplit/ipc.html#names) | 九个标签不同，三十六对关系相同。核查命名约定 |
| [设计和飞针表一致，铜图不同](https://qin-z-x.github.io/ProbeSplit/ipc.html#copper) | 看 K04 的 A2–B2 与 A2–B1。另查原版 DRC 和走线 |
| [飞针表经人工改动](https://qin-z-x.github.io/ProbeSplit/ipc.html#table) | K03X 只改 K03 的四行飞针表，让包内关系吻合。对照存档仍多通十二对。这是教学反例 |
| [少铜仍通](https://qin-z-x.github.io/ProbeSplit/ipc.html#loop) | 切换两张铜图，检查顶面 (14.224, 4.826) mm。下支路少铜，上支路仍通，单凭通断表无法发现 |

## 拿十对差异做一次交接

换线版少通 A1–B1、B1–C1、A2–B2、A2–C2、A2–D2，多通 A1–A2、A2–C1、B1–B2、B1–C2、B1–D2。一共十对。标出 **A2、B1**，每对都至少碰到其中一个。只标一点一定不够，例如 A1–A2 和 B1–B2 没有共同端点。这个下界和刚才的两点方案相等。

再看[四点分组版](https://qin-z-x.github.io/ProbeSplit/ipc.html#fork)。原有的 LINK 分成顶面 A2、B2 和底面 C2、D2。四对跨面读数都变了。顶面两点或底面两点，都能覆盖全部四对差异。没有哪个焊盘是每种最小方案都要标的。若挑 A2 和 C2，就会漏掉 B2–D2。

这里问的是**少看哪些端点之后，余下的所有相互关系都能对上**。它给出复查范围，不能把被标端点叫作损坏位置。一处搭桥可能关联一整组正常焊盘。过孔单独核对，不参与手持表笔端点的最小集合。

## 复算命令

在仓库根目录，使用已安装项目依赖的 Python 和带 Web Crypto、DecompressionStream 的 Node.js。下列命令在 Windows、Python 3.13 和 Node.js 26 上复查。`ipc_samples` 只会创建新目录。也可以从页面底部下载样例输入。

```sh
python -m tools.ipc_samples ipc-demo
node tools/ipc_cli.cjs ipc-demo/SplitLab.356a ipc-demo/SplitLabSwap.zip
node tools/ipc_cli.cjs ipc-demo/SplitLab.356a ipc-demo/SplitLabNames.zip
node tools/ipc_cli.cjs ipc-demo/SplitLab.356a ipc-demo/SplitLabFork.zip
node tools/ipc_cli.cjs ipc-demo/SplitLab.356a ipc-demo/148-K05.zip --reference ipc-demo/148-K01.zip
node tools/ipc_cli.cjs ipc-demo/Pulse.356a ipc-demo/Pulse.zip --isolate-nc
```

| 输入 | 预期输出 | 退出码 |
| --- | --- | ---: |
| 换线 | 少通 5 对，多通 5 对。所有最小方案都含 A2_1、B1_1 | 1 |
| 改名 | 少通和多通都为 0，9 个端点的标签不同 | 0 |
| 分组 | 少通 4 对，列出两种各 2 点的方案 | 1 |
| K05 加存档 K01 | 焊盘对相同，顶面有少铜证据。不提供存档 ZIP 时看不出这一处，退出 0 | 1 |
| 555 | 60 点，1,770 对。U2_7 单列，12 处尺寸局部核对。去掉 `--isolate-nc` 则拒绝 | 0 |

加 `--json` 输出可复查的报告。批处理请先读 `requires_review`，它同时考虑分组、飞线提示和可选的铜图对照。`status` 只描述网表、通断和飞线。例如 K05 的 `status` 为 `agree`，补上 K01 存档后 `requires_review` 仍会变成 `true`。退出 0 表示范围内分组相符、没有飞线提示，在提供另一份 ZIP 时也没有发现图元增减或采样超限。退出 1 表示有上述差异或提示，2 表示输入不支持、缺少明确的 N/C 约定或无法稳定配准。`--isolate-nc` 只用于已经确认每个 N/C 各自独立的项目，不能按字面猜测未接脚语义。


## 复查方法与证据

### 从独立文件到同一组端点

- 嘉立创 EDA 专业版 4.1.148 的副本通过 [getIpcD356AFile](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_manufacturedata.getipcd356afile.html) 取得六份网表。三份新工程额外读取各自的原理图网表、原理图和 PCB 检查结果、飞线和制版 ZIP。旧版制版输入保留 4.1.140 与 4.1.148 的独立导出。见[样例来源](../examples/ipc/origin.json)。网表和同源的飞针表并不构成两次独立实物测量。
- [网表读取器](../probesplit/static/ipc-input.js)只支持记录过的专业版子集。单位 CUST 0，每格 0.00254 mm。按固定列读取 317 和 327，通孔和过孔分开。记录 378 和 078 只检查格式，不从它们推断通断。板框只处理从原点起始的矩形。拒绝不支持的别名表、记录、角度、层、单位或尾部数据。文件上限 1 MiB、12,000 行，网名限 14 位以内的受支持 ASCII 标记。
- [对齐](../probesplit/static/ipc-register.js)按位号、脚号、板面、类型和 XY 逐点建立一对一映射，不使用网名作匹配依据。半格为 1.27 µm，这里留出导出舍入余量，采用每轴 1.4 µm 上限。它是本项目的文件配准阈值，不是工厂公差。通孔另核孔宽，过孔核中心、孔径及两面铜径。不同原点、整体翻转、缺失焊盘和过孔数量不一均停止，不自动猜对应关系。
- [555 样板](https://qin-z-x.github.io/ProbeSplit/ipc.html#pulse)中 J1_7 有四个同名槽孔，IPC 没给出完整槽长，位置和短边可核。U2 八脚长圆焊盘的第二个长度与直段相符，按短边与直段合计对照。这两种情形共 12 点都单列为局部尺寸核对。未验证完整外形、开窗或可接触性。U2_7 的原始 PCB 快照网名为空，IPC 记录 N/C，飞针表单列一个代号，该例按已知的独立点处理。
- 铜图沿用[制版包自查的适用范围](fab.md)。本次额外要求过孔参与分组稳定性检查。用内缩和外扩 5 µm 分别求整个分组。若只影响过孔，仍停止。每份 ZIP 至多 8 MiB，焊盘、过孔各至多 512 个，铜图元至多 2,048 个。内层、任意多边形覆铜、异形板及未识别的文件不作通断判断。

### 为什么能找出最小集合和并列答案

先把网名换成分组，再用“任意两点是不是同组”比较。只要标出的端点盖住每一对变化，去掉这些端点后，两种分组必然相同。反过来也成立。这个量就是分组距离。方法参考 Dan Gusfield 的 [Partition-Distance](https://csiflabs.cs.ucdavis.edu/~gusfield/cpartition.pdf) 与 H. W. Kuhn 的 [The Hungarian Method for the Assignment Problem](https://onlinelibrary.wiley.com/doi/10.1002/nav.3800020109)。

在两种分组间做一张交叉表，单元格是交集里的焊盘数。要保留的单元格不能共享行或列，否则仍有一对应通却断或者应断却通。反过来，选出的单元格互不占同一行或列时，它们包含的焊盘全部可以保留。给小的一侧补零。最大权分配的总重就是最多能留下的点数。

[实现](../probesplit/static/ipc-review.js)用整数求解。`review.proof` 依分组首次出现顺序记录选列和行列权值。每格对应的行权值与列权值之和不小于格内点数。选中的格恰好相等。任意分配都无法超过这些权值的总和，读者据此可以检查最优性。编号从零开始。

判断并列时只保留取等号的格。从每行指向占用该列的行。某条未选边能进入另一套最优分配，当且仅当它能在该图上闭合成交替环。环内轮换不会改变上界，反过来任意两个最优分配的差也会分解为这样的环。按强连通分量核对有焊盘的格，忽略只在补零格之间的交换。报告中 `always` 是每种最小方案都需复核的点，`sometimes` 是只有部分方案会标的点。`one` 和 `other` 最多举两套，不能据此断言只有两套。

### 核验范围

```sh
python -m unittest tests.test_ipc
node tools/check_ipc_review.cjs
node tools/check_ipc.cjs --page
python -m tools.ipc_web
```

[浏览器端检查](../tools/check_ipc.cjs)的结果由[独立 Python 复算](../tools/ipc_score.py)逐对比对。设计端来自原生快照或绘图数据与原理图回读。制版端按孔环在两层建立连接，使用两档栅格、标称多边形和内外偏移多边形。最后核对原始 IPC 行、端点位置、逐对关系、过孔关系、举例与复核集合。几何差异点另取半径 2 µm 的邻域，要求一侧有铜、另一侧没有。不是对两张图做全覆盖测量。

| 对照来源 | 配对数 | 焊盘对比较 | 含过孔的比较 | 复核位置 | 有并列解的配对 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 原厂导出 | 78 | 7,356 | 2,311 | 32 | 9 |
| 人工改飞针表 K03X | 4 | 144 | 36 | 1 | 0 |

原厂对照采用 6 份 IPC 和 21 套制版资料。九点板共有 4 份网表，分别配同布局的 19 套原生制版资料。555 和十六区练习板各配 1 套。另拿 4 份九点网表分别配改过飞针表的那一套。每个位置只对它所在的版本组合负责，统计有重复使用，不是制造批次或独立试用人数。

[最小方案的单独测试](../tools/check_ipc_review.cjs)穷举 1 到 6 个端点的全部 44,168 对有序分组，遍历端点子集核对最少点数、每种答案的交集与并集，其中 26,974 对分组有并列最小解。再做 288 组有固定种子的较大样例和 512 点边界。另有[异常输入与边界测试](../tools/check_ipc_edges.cjs)，包括重复脚号、过孔独自处于临界间隙、存档配错、版本混用和 N/C 未确认。

这些试验用于软件交叉验证。实物接触、制板品质、生产可接受性与外部试用反馈都需要另外的证据。
