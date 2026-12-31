# 目标验收表

**先复算三例**　[STAR](https://qin-z-x.github.io/ProbeSplit/#star) 检查支路定位与接触提醒，[BAT](https://qin-z-x.github.io/ProbeSplit/#bat) 对比改版前后并扩大故障集合，[LOOP](https://qin-z-x.github.io/ProbeSplit/#loop) 区分不可辨识与冲突。可从[源码根目录](../README.md#三个可运行的测试案例)执行 `node tools/three.cjs` 或安装后执行 `python -m tools.three`。九组结果及各自的模拟输入保存在[验收输出](../evidence/portable.json)的 `examples` 下。另有[客户端导入与两项菜单的实测步骤](../extension/README.md)。

**从演示接着做**　[第二笔改动支路](https://qin-z-x.github.io/ProbeSplit/#demo-star) · [核对原板六对预测](https://qin-z-x.github.io/ProbeSplit/#demo-pairs) · [在加点版量第三笔](https://qin-z-x.github.io/ProbeSplit/#demo-ps1) · [增加孔前裂纹](https://qin-z-x.github.io/ProbeSplit/#demo-t2) · [把并联回路的通改成断](https://qin-z-x.github.io/ProbeSplit/#demo-loop)。入口只给出样板和模拟操作。候选、冲突和通断表由判定程序重新计算。断网时在源码的 `docs/video.html` 点对应章节，再点播放器下方的试量按钮。

**A1、A7、A8 追加对照**　[两版各通 10 对](https://qin-z-x.github.io/ProbeSplit/ipc.html#swap)，但两版原理图和 PCB 都通过各自检查。用独立导出的 IPC 网表定位跨版差异，再用[四点分组](https://qin-z-x.github.io/ProbeSplit/ipc.html#fork)检查两组同样简短的复核方案。[方法](ipc.md)和[原始结果](../evidence/ipc.json)分列原厂文件与人工反例。该补充不改变原交件和测试范围。

**加入接触解释后再看 A3 与 A4**　[三笔都断](https://qin-z-x.github.io/ProbeSplit/contact.html#fourth)与[换面仍断](https://qin-z-x.github.io/ProbeSplit/contact.html#touch)对照。前者的第四笔能分开两种解释，后者仍要保留 T04 和 J2 两面都没接触好的可能。续测须核对原文件，复算失败不能改动已有读数。见[验证范围](touch.md)。

**先试一轮**　[从原版六个端点对开始](https://qin-z-x.github.io/ProbeSplit/blind.html#B39.both.AB-AC-AD-BC-BD-CD)。A3、A4、A5 的追加对照采用 44 份嘉立创原生导出。[核对实验](blind.md)后也可以用 [Windows 菜单 17 或 bench](bench.md) 从工程副本直接生成本机落针页。新增实验均为文件复算，保留原立项的验收范围。

**交件后的补充实验**　[九焊盘挑战](https://qin-z-x.github.io/ProbeSplit/check.html)用整板设计快照和八份原生导出文件比较端点通断、跨网连接与正片差异。K04 表明导通总数相同仍可能接错，K05 表明端点读数相同仍可能缺铜。[方法与数据](audit.md)单独列出。原先 A1–A8 的目标与交件版本保持原样。

立项原文见 [proposal.md](proposal.md)。[开发前的约定](https://github.com/Qin-z-x/ProbeSplit/blob/378295b/plan/acceptance.md)保留在历史版本中。以下为开发者的核对记录，主办方评审另行进行。复现入口见[一键复验](verification.md)。

| 编号 | 可检验的目标 | 预期与失败条件 | 状态 |
|---|---|---|---|
| A1 | EDA 真实工程输入 | 只打开副本，交叉验证 SCH、PCB、布线快照。输入文件前后哈希一致。错误网表、未支持的铜结构给出原因 | [工程读取](capture.md)与[两板试验](survey.md)。确认 3/3 与 14/14 个命名网可分析。[GND 四槽孔核对](ground.md)，不支持的旋转槽孔另有拒测测试 |
| A2 | 分层几何和单开路 | 同层接触和跨层投影的判定不同。拆段、重复段、焊盘内尾段不能制造额外故障 | [分层图及归并](solver.md)和[自动测试](../tests)。[原生副本](../evidence/native)对照去过孔、去线段 |
| A3 | 自适应诊断 | 三支路星形网的 AB 断、AC 通只剩 B 臂。跳过不会伪造证据，禁测和撤销可恢复 | [STAR 样板](coupon.md)定位 T03。读数、回放和禁测见[操作说明](workbench.md) |
| A4 | 不可观察与冲突 | 断一臂仍通的回路不能宣告唯一正常。AB 通、BC 通、AC 断要指出冲突读数与复测位置 | LOOP 下支路删线[仍无飞线](../evidence/native/loop_lower.json)。[冲突和复测](solver.md) |
| A5 | 改版收益 | 以固定位置的七种假设比较。四端点分出六组，增设中间测点后预期能分出七组。增加更靠近过孔的裂纹时仍有盲区 | [BAT 改版](revision.md)可分假设对 20/21 → 21/21。加入 T2 后 27/28，V 与 T2 同组 |
| A6 | 实际新增测试点 | 在副本中加入 TEST 焊盘，重开后核对网络、层、坐标、阻焊、原端点、DRC、飞线及输入完整性 | 原厂回读 [Pulse](../evidence/pulse-verified.json)、[SplitLab](../evidence/splitlab-verified.json) 与 [GND 三点](../evidence/pulse-ground-verified.json)。三组改版共 5 个 TEST，铜径 0.8 mm、开窗 0.9 mm、无锡膏覆盖。另保留[三点被拒的钢网](ground.md) |
| A7 | 独立校验 | 逐故障重算连通性，与快速方法及手算对照。报告真值保留、错误唯一定位、最坏与平均步数及不利样例 | [逐项数据](../evidence/portable.json)。真值保留 2,442/2,442 步，错误唯一定位 0 次。[独立生产文件复算](cam.md) 29,802 位 |
| A8 | 离线复现与交付 | CLI、离线板图与回放、工程样例、一键回归、中文说明、至少三个可执行用例、操作视频 | [在线试用](https://qin-z-x.github.io/ProbeSplit/)、[离线板图](../docs/index.html)、[原生工程](../examples/SplitLab)、[三例输入与命令](../README.md#三个可运行的测试案例)、[验收](verification.md)、[九章操作演示](https://qin-z-x.github.io/ProbeSplit/video.html)、[哔哩哔哩公开播放](https://www.bilibili.com/video/BV1es2bzrEiA/) |

**立项外追加测试**　A7 按三种测量顺序给出准确的模拟读数。[另一次主动注错](misreads.md)暴露了普通模式中错误的唯一定位。对同一记录开启复核后，504 条路径都在追加读数后回到原始可辨类别。这项扩展未计为新的立项目标。

**落针位置复核**　对 A3 推荐的端点，另用[原厂两面阻焊、铜层、钻孔与飞针表](landings.md)核对建议接触区。回归覆盖 224 个接触面和缺失开窗反例，没有实物测量。

**端点核对和制造图复查**　[三次读数反例](https://qin-z-x.github.io/ProbeSplit/#lab-M17)演示 A4 的适用边界。[28 份原生导出](native-lab.md)补充 A2、A5、A7 的证据。四种条件在两版中共保留 144 对旧端点关系。新增测点能分开 T03 与 V01，仍分不开 T06 与 V01。结论仅指图形和读数模型。

**辅助复测**　[十六区练习板](practice.md)把 A3、A4 和 A5 的对照题放入同一份原生 PCB。可从[第 14 区](https://qin-z-x.github.io/ProbeSplit/practice.html#z14)开始，翻看背面，先测 AC，再测 AE。程序将文件演练与手工记录分开。该扩展未计为新的立项目标，未进行实物测试。

**工位限制与跨版本复验**　[两支表笔](motion.md)扩展 A3、A4、A7。用同一故障集比较读数与落针，不同接触条件先报告还能区分多少类。[两版客户端复算](audit.md#同样的八套输入换个客户端)覆盖原板回读与八份变体。各版本逐项记录，原 A1–A8 仍以立项时约定的范围为准。

**同层铜边排查**　[同样只看八对](gaps.md)给出整板核对的另一个边界。K03 把 K01 三个异网对里按距离排在最后的两张网连在了一起。另用 555 制版图的副本做软件注入，核对漏项和额外连入的网络。原 A1–A8 的目标和统计口径不变。

**用制版 ZIP 直接推演**　[制版包开路台](open.md)复用原有的判别和冲突复核。走线按可独立开口的区间编号，候选与原生设计快照分别统计。18 份原始导出的互验单独列在 `web.zip_open`。K02 的通断能确定一条支路，尚不能确定缺口中心。K05 端点全通仍有缺铜。

**落针余量与补测**　[检查同一张原板的双面开窗](contact.md)。改变接触直径，确认故障集合未变。555 样板 BAT 网在演示条件下能分 4 组，沿用两笔后再模拟补一笔，恢复到能区分正常和 T04。双路径 LOOP 仍只有 1 组。属于交件后的扩展，未改变原始目标。

## 预先约定的指标

每个可触达焊盘对提供一位通断读数。两种假设在所有可测对上都相同时，它们不能通过调整测量顺序区分。对 n 个假设，令每个等价类大小为 s，能区分的假设对数为 n(n−1)/2 − Σ s(s−1)/2。比较前后保持故障位置及数量不变。

固定基线按焊盘名称排序，按顺序检查成对通断，达到同样的可观察类别即停。动态方案也必须在获得读数前选对。所有离散故障等权，分别比较平均与最坏步数。结果仅反映所列用例和假设，不能解释为现场失效率或任意位置的唯一定位率。

对每条模拟记录，逐步检查真实假设是否仍在候选集合。唯一定位时检查是否与真实假设一致。无法区分时保留整组，观测冲突时撤回确定性结论。
