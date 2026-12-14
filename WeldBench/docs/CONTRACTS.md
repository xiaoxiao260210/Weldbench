# 首版数据与接口契约

- 固定模板目录由 `--data-root` 下的 `--reference` 指定，默认 `D:\WeldData` / `MMA_BVE_130_R1_Q`。只读数据；请求只能选择已发现的记录和 Job，不接受任意文件路径。
- 基准优先 `cam_corr_ref_{intensity,profile}.tif`，其次同名 `ref_*.tif`；禁止自动使用基准 PNG。实测使用 `{intensity,profile}.png` 与 `results.csv`。
- TIFF 解码零偏默认 32768，仅作为显式、可调整的导入假设；未经原软件确认。零偏扣除后高度 <=0 为无效；PNG 实测高度 0 为无效。所有物理值按 XML scale_x/scale_z/distance_trigger 计算，当前参考 TIFF 与 XML 是否同采样尺度仍需确认。
- 基准 TIFF 自身行列定义基准局部栅格，绝不把 XML 的分段下标直接套到尺寸不符的 TIFF。来源尺寸/不一致状态必须展示。
- `rootspline.rs` 的两列为横向像素和扫描行。参考 TIFF 行 r 对应根线行 r+start，按原下标插值，禁止按图高比例拉伸或越界外推。该 start 默认为 0，是待核实的对应假设。ROI 按横向距根线划分，默认焊缝 ±3 mm，左右母材分别 [-10,-5]、[5,10] mm，可调整。
- 注册变换为 current -> reference。OpenCV SIFT/RANSAC 或模板相关提供粗配准候选，物理坐标用刚体解；Open3D 在根线两侧母材 ROI 上进一步估计刚体变换。母材本身也可能变化，不预设其稳定；保留未配准结果、变换和匹配诊断，拒绝候选时回退前级并明确提示。禁止非刚体拉伸。
- 二维目标图和高度数据通过同一个三维变换投影到参考 XY 栅格；最近栅格命中保留，无命中保持 null，不填补分析值。配准为探索结果，不是工艺质量判定。原始与配准后统计分别使用各自有效覆盖，点数同时输出，不应直接将两者差额认作已消除的工艺变化。
- 轮廓为 2.5D 扫描栅格，Z 差是参考坐标高度差，不是法向距离、板厚或全工件坐标偏差。三维显示抽样约220×128点，数值统计与截面使用全分辨率。二维预览仅用于显示，横轴为扫描方向，原值不被缩放修改。
- results.csv 是分号分列、点号千位分隔、逗号小数的格式。例如行号 `1.000` 是1000，`5,532608` 是5.532608。检查原始行号连续性；真实零值保留，无效位置为 null。
- 测量曲线是实测软件原始结果；无基准 results.csv 时不得伪造基准宽度/余高曲线。软件将参考截面、已配准的截面与表面高度偏差曲线作为共同比较结果，并额外展示来源明确的实测指标。

HTTP JSON（同源，本机 127.0.0.1）：

| GET 路径 | 参数 | 响应 |
|---|---|---|
| `/api/catalog` | 无 | 基准名、记录列表、Job、TIFF 可用性 |
| `/api/compare` | `run`, `job`, `offset`（32768/0）, `align`（icp/image/raw）, `start`, `weld`, `inner`, `outer` | 元数据、根线和ROI、配准质量、二维预览、采样三维点、逐行偏差/源行映射/测量曲线 |
| `/api/slice` | 同上加 `row` | 参考坐标该行的 X/参考Z/实测Z/偏差 |
| `/api/task-image` | 无 | 工件总览 JPEG |

错误统一 JSON `{error: string}`，非法输入400、缺少文件404、内部失败500。数组中无效数值序列化为 null。源数据改变后重启服务刷新内存缓存。首版不写数据、不对外发布。

基准编辑 `/api/preview?project=ID&seam=ID` 增量返回 `surface` 与 `segments`。`surface.heights` 为扣除所选零偏后、乘 scale_z 的高度二维数组，<=0原始高度为null，采样步长为 `rowStep`/`colStep`，`zCenter` 仅用于三维显示平移；不改源图及分析分辨率。点坐标由原始行列乘scale_x/distance_trigger构造，抽样最多300×128。二维与三维共用 first/last/rootStart/half/inner/outer；当前监控点在有效起止行内连续着色，XML分段不再切开中间区域。三维控制点可在缺测位置显示交互标记，但不作为测量点参与计算。单参考聚合直接复制有效型面，不计算无意义的单样本分位区间，lower/upper仍为null。

## 项目工作流契约（Phase 2）

- `projects/*.json` 为原子替换保存的本机项目；项目 ID 为32位hex，路径不能由 ID 逃逸。项目源文件只读，输入支持本机绝对目录路径；首页可继续已有项目。
- 一个配置对象对应 XML Naht_index 的一条焊缝，归属 Job；当前分析由用户确认的first/last连续范围限定，中间不再与XML分段求交。XML只提供默认首尾与可复用边界，缺测/无根线覆盖仍保持null。左右板材ROI目前对称；旧批次按原分段规则复核。
- confirmed/excluded/pending 状态独立于 coordinateConfirmed。排除必须有原因；confirmed 必须有基准 TIFF。所有焊缝均已处理且至少一条 confirmed 才可启动批次。
- 批次保存配置版本和完整焊缝快照。编辑配置不会改变正在运行任务的参数或历史快照。原始源文件按路径引用，用户须保留；详细复核按快照参数重新计算。
- 筛查状态：error（无法处理）；review（坐标未确认、尺寸不匹配、配准未采用、焊缝有效覆盖<50%或任一ROI<30点）；suspect（可信条件满足且任一ROI的绝对Z差P95超对应阈值）；within（上述筛查阈值内）。阈值内不代表工业合格或长期稳定。
- 批间极差只使用 within/suspect 的焊缝 P95；至少两份有效记录才显示。排名也显示待复核数据，但有明确标记，不参与稳定性结论。
- 单项目不允许并发多个任务；运行期间允许编辑形成新版本。中断任务保留已完成结果并允许重新运行。
- `POST /api/projects` 新建（name,reference,folders）；`GET /api/projects` 列表；`GET /api/project?id=...` 详情；`POST /api/seam` 保存（project,seam,config）；`GET /api/preview?project=...&seam=...` 基准图；`POST /api/batch` 启动（project）；`GET /api/report?project=...&batch=...` PDF。
- 详细比较/截面/目录接口可带 project,seam,run,batch，使用项目来源与对应历史配置。旧接口兼容。写入接口校验浏览器 Origin，仅本机服务。
- 二维预览保持像素比例，完整原图独立于投影范围；显示缩放平移不改变统计、源值或坐标变换。

## 人工复核与评估补齐

`POST /api/review` 接收 project,batch,seam,run,conclusion,note。conclusion 为 open / confirmed-change / no-change / data-issue；作出非open结论时必须有依据，note最多2000字。只有已生成结果可复核；每次追加 at 时间及意见到批次 reviews[seam:run]，不修改 results、snapshot 或 project.version。报告保留全部复核历史。

“当前样本较稳定”至少需要两份所选实测、该焊缝所有记录均完成且自动状态全部within。区域比较支持weld/left/right；批间波动为同区域P95极差，仅使用有效记录，未知值排序靠后。筛选按焊缝保留批次上下文，单次报告仍导出完整批次。

## 原生文件夹选择（2026-11-05）

`POST /api/pick-folder` 接收 kind（reference/run）和 initial（初始浏览目录），在本机弹出原生文件夹选择窗口；选择返回 path/name，取消返回 path:null。取消不清空已有选择，同时最多一个窗口。项目创建仍用已选绝对目录引用源文件，不上传、不复制。新建页面删除手工路径输入框，以目录卡片显示选择结果并允许移除实测目录。

## 多选及平均参考批次（2026-11-05，替代逐个选择方案）

- `/api/pick-folder` 使用 Windows IFileOpenDialog，设置 FOS_PICKFOLDERS + FOS_ALLOWMULTISELECT + FOS_FORCEFILESYSTEM；通过 GetResults 读取所有目录。返回 paths 数组，取消返回空数组；兼容 path 首项字段。基准/实测共用相同多选实现，支持追加与移除，双侧去重且不能重叠。
- 项目 references 保存全部基准，reference 兼容旧单路径字段；configurationReference 明示根线/XML来源。优先选择参考中带根线配置的目录；均为现场PNG记录时可使用服务既有标准配置，来源在编辑页和报告可见，仍须人工确认。
- 一个参考样本直接使用原样本；多个样本先图像+刚体ICP对齐到首个可读样本，再分别对二维强度与三维有效高度取算术平均。缺失值不按0参与，不填补测量。图像/ICP未采用、重叠<50%的参考不混入；记录拒绝原因。用户明确要求平均值，中位数草案失效。
- 逐点5%–95%分位数为经验样本区间，至少2个有效样本。实测超区间偏差在区间内为0，下方为负，上方为正，无可靠区间则null。多参考筛查用超区间绝对偏差P95与配置阈值比较，原始相对均值P95单独保留。
- 可用参考不足2份、部分样本被拒绝、区间覆盖<30点或<对应ROI有效点50%，均须复核。区间不是总体置信区间；坐标确认与计量标定条件继续有效。
- 二维图、三维平均参考、截面区间、超区间曲线和PDF使用同一批次来源。批次results保存baseline诊断与excessMetrics。新建草稿保存在projects/new-project.draft，刷新不清空用户选择。

## 项目切换与删除（2026-11-05）

- POST /api/project/delete（id）：验证项目ID且拒绝运行中任务，将项目JSON原子移至projects/.trash/，清除缓存；不操作任何原始数据文件。
- GET /api/projects/deleted：最近删除列表。POST /api/project/restore（id）：恢复同一项目JSON；同ID已存在时拒绝覆盖。
- 右上角项目选择器在所有主页面可用。同名项目显示时间区分。项目管理为原页面上的弹窗，不切换到管理页面。
- 首页保留当前项目引用和继续入口；浏览器localStorage中weldbench.workspace.v1按项目ID隔离页面、焊缝、筛选、分析任务和编辑/复核草稿。切换保留当前工作页，刷新恢复位置。草稿不冒充正式配置，保存后清除对应草稿。

## Web竖向显示（2026-11-05）

API图像仍为原有显示转置格式，不改分析数据与配准坐标。Web将其还原为横向像素X、扫描行Y：根线/ROI随同变换，扫描方向自上向下，左右板材保持原关系。详细图点击按有效图像边界内的Y位置选择行，拒绝留白区域点击。缩放、平移、截面同步沿用同一显示映射。

焊缝列表改为默认closed的details选择器；展开搜索，选择后自动关闭。编辑页采用左侧竖向图、右侧参数；长图等比例适应，不强制拉伸。

## 图上ROI编辑契约（2026-11-05）

仅变更Web基准编辑器。所有鼠标屏幕坐标先逆变换到参考栅格，再按该扫描行的根线X和scale_x换算毫米偏移。缩放锚定鼠标所在像素，平移不改ROI；数据和分析坐标不缩放。

拖动half/inner/outer边界复用现有对称ROI参数，不引入局部型面变形或修改根线。边界不能互相穿越，距离保持0<half<inner<outer≤40。可见且位于图像横向范围外的手柄也可拖回有效视野；缺失根线的扫描行不允许ROI命中。图上修改只进入编辑草稿；正式保存仍经后端原有参数校验，后续分析按已保存配置计算。


## 根线校正契约

每条焊缝可包含 `rootCorrections: [[全局根线行, 横向修正毫米], ...]`；缺失或空数组表示原始根线。控制点最多64个，必须有限、行递增且位于原始根线覆盖内，横向修正绝对值不超过XML横向幅宽。修正量按行分段线性插值，两端取最近控制点修正量，叠加在原始根线横向坐标；原始根线本身不外推。所有显示、板材ICP及参考批次聚合、ROI指标与截面均使用同一修正。校正量是分析坐标规则，不变形原始点云或图像。

校正默认锁定，仅用户主动开启后允许图上编辑；支持局部控制点和整条横移，恢复原始将校正清空。编辑为草稿，保存后作为新项目版本供后续分析；批次快照保留校正量，历史复核读取当时快照，缓存键包含校正量，禁止通过共享可变XML配置覆盖其他焊缝。`rootspline.rs`和XML不写回。预览返回原始roots及已保存rootCorrections，客户端叠加草稿校正；分析响应rootX是最终有效根线。


## 设置分类与来源展示

基准预览增量返回 `source`（XML尺寸、配置/根线目录、首个有效基准的原始文件、16位格式、实际应用的零偏）和 `defaults`。源数据用无输入控件的只读信息展示，不增加源文件写接口。defaults与创建项目共用seam_defaults：first/last由该焊缝XML分段最小/最大行推导；ROI距离、阈值、配准是软件初始设置，rootStart/offset是导入假设，不能标为原始工艺标准。PNG实际零偏始终0，即使TIFF导入设置保留32768。

前端按监控区域、分析规则、高级导入、确认记录分组，参数标签不再显示已调整标记，初始值与来源保留于悬停提示和只读详情。高级rootStart/offset默认折叠且fieldset禁用，主动编辑后解锁；切换焊缝/保存后重锁。禁用只影响操作入口，保存仍显式读取既有值，禁止因字段锁定而丢配置。只读原始XML范围与可编辑分析范围同时保留，原有草稿/字段ID/保存接口兼容。所有修改只写本机项目，既有批次快照和源文件保持原逻辑。


紧凑布局不改变上述字段与保存接口。first/last在前端保留内部crop分类，但显示为分析起始/结束行；“连续分析范围”默认折叠且摘要持续可见，实际值保持沿用，范围内连续计算。来源及初始值移到只读详情和字段title，不删除来源信息。桌面面板滚动不带动整个页面增长；表单校验不因折叠丢失，invalid事件先展开相应details。高级导入锁定逻辑沿用，默认source/rules/crop/help关闭；排除状态的原因必填且自动展开，符合后端既有要求。


## 当前范围规则与历史兼容（替代原分段掩码）

用户已明确要求连续工艺分析。所有当前预览/当前compare以及新批次采用continuous：first<=局部图行+rootStart<=last；根线、缺测有效性及点云配准规则沿用，中间不再以XML段过滤，包括原始results.csv曲线的有效对应值。首尾默认仍由该焊缝原始区段推导，可分别复用选定区段的start/end；选择跨界时同步另一端避免倒序，普通单端选择不覆盖另一端。

新建/保存焊缝写rangeMode=continuous，新批次及逐缝snapshot明确冻结continuous。历史compare/slice按batch快照读取rangeMode，旧快照缺失时按segments重现；当前compare强制continuous，不把未保存的模式迁移写入旧项目。Analyzer缓存键包含模式，避免同一数值范围的连续与历史分段结果混用。评估与PDF标明所用规则。历史批次结果不重写，源XML与根线文件不写回。


## 截面查看状态

sectionRows按项目/焊缝存于浏览器工作区，为参考图局部扫描行，不写入项目配置/批次快照。二维点击在当前缩放/平移坐标中反算局部行，显示根线行=局部行+rootStart；三维点击参考点的行号同步。点击不修改ROI，移动超过4CSS像素才认作拖动。查看行可超出分析范围，但不改first/last或连续统计规则。

三维定位线使用3CSS像素粉线并禁用深度遮挡；基准页按预览采样型面定位，复核页完整slice到达后按实际current型面重建。缺测样本不跨接测量线；全行不可用时的标记仅定位扫描行，不用作测量。分析、配准和源文件接口未改变。

## 三维纹理显示契约

surface-texture.js复用现有预览图及采样高度，不新增分析API。预览PNG仍为转置编码：图像宽=扫描行数H、高=横向像素数W；纹理UV为((row+.5)/H,1-(col+.5)/W)，使用flipY与sRGB。尺寸或采样栅格不符、无法构成有效面时回退原点云并提示，禁止静默拉伸。完整四个有效采样角点才生成两个三角形；PNG alpha继续生效，不保证抽样步长内的每一个细小缺测都被几何表达。

基准图data.im及复核images.reference/current与几何对应，current为已经投影到基准栅格的图，禁止使用未配准original。纹理模式隐藏点云、显示MeshBasicMaterial表面，关闭恢复原有颜色；参考叠加透明度与overlay开关沿用。粉色线按三角面与指定扫描平面相交绘制，点击面按UV回算行；不改高度数组、ICP、偏差、曲线或报告。基准texture3d按项目存浏览器工作区，复核存weldbench.detail.texture3d，不写项目配置。切换数据释放map/材质/几何，纹理开关不改变相机。

## 高度伪彩色显示（2026-11-05）

三维着色下拉框替代原纹理复选框，基准regions/texture/height，复核deviation/texture/height。新display3d偏好优先；未设置时沿用旧texture3d值。只写浏览器显示状态，不改变项目配置。二维仍为强度图。

height-color.js读取已有采样点的原始物理Z（相机居中前），有限值极值作为色标，保留零和负值，忽略缺测；平面常数高度用色谱中点。复核基准与对齐实测合并取极值，保证同Z同色，自动范围仅针对当前显示样本，跨Job不会固定同一色标。不使用高度差、不扣板材趋势。网格沿用完整四角规则与UV选行/扫描平面截线；缺测留洞。区域/纹理/高度之间切换只改变显示，不重置相机/ROI/查看行。切换数据释放新增高度mesh的几何和材质。当前坐标/零偏待核实限制仍适用，色标不是绝对计量确认。

## 二维/三维显示方向（2026-11-05 当前规则，替代仅更换相机的旧修正）

原始物理栅格(x,scan,z)不变。前端scanToWorld统一显示映射为[x-w*sx/2,z-zCenter,scan-h*sy/2]，相机回到world+Y/+Z侧。在默认视图同一高度的点中，图像左/右对应屏幕左/右，扫描开始/结束对应上/下，同时Z增大投影向上。此显示嵌入不作为原始分析坐标，不写回点云，不改变高度正负、ICP或统计。

基准点云、纹理/高度mesh、根线与ROI控制点、扫描范围边界、截面线和复核图元全部使用该映射；纹理UV仍按原始行列，不做UV镜像。范围3D拖动的world Z位移改为加deltaZ/sy，与新显示映射的逆方向一致；横向拖动仍加deltaX/sx。任意旋转后屏幕左右可随观察侧变化，复位回默认方向。

## 适应窗口与ROI显示状态

fit-camera.js沿既定观察方向，遍历有效显示点计算水平/垂直视锥约束，保留约8%投影边距；不以长扫描轴的包围球半径限制窄屏缩放。基准用参考点、复核用参考和对齐实测联合范围，resize设置aspect后再复位。只改变相机，数据/UV/颜色不变。

roiView按项目保存在浏览器工作区；复核独立存weldbench.detail.roiView。visible及opacity只控制ROI填色、线和手柄；区域色模式隐藏后恢复中性点色。根线、范围边界和截面独立可见，隐藏/0透明度不命中ROI边界；选择调整入口重新显示ROI。值和版本不写服务端。

## 导数图接口与显示契约

GET /api/reference-layer?project=...&seam=...&source=intensity|height&order=1|2&direction=x|y|xy：从当前基准单样本/配准平均栅格计算。GET /api/image-layer复用compare查询（含project/seam/run/batch历史上下文），附加view=reference|current|original及同样source/order/direction；current使用投影到基准坐标的数值栅格，original使用完整实测栅格。均返回image（与原预览同转置PNG）、source/order/direction、unsigned、range、unit、validCount、smoothing、display。未知阶数/方向/源/view报400。API无写入操作。

一阶归一化Sobel为dx/(8*sx)、dy/(8*sy)，二阶为dxx/(4*sx²)、dyy/(4*sy²)，组合分别hypot(dx,dy)和dxx+dyy。3×3 Gaussian与3×3 Sobel的完整有效支持为5×5；边界/缺测邻域留空。高度按当前scale_z转毫米且仅原先有效点参与；强度使用解码强度单位，不从8位预览反算。求导不按ROI裁切，避免制造区域边界。高度一阶单位mm/mm、二阶1/mm，强度相应为强度单位/mm或/mm²。渲染按逐图有效数值绝对值P99（幅值从0开始），有符号使用对称色标且不取绝对值；无有效数据返回透明预览与range=null。

浏览器imageLayer视图偏好不写配置。RoiEditor与Three.js贴图共用当前已解码image，data/zoom/section不变；用户切换二维视图时自动选择三维texture（界面名“同步二维图像”），手动选其他三维着色仍独立生效。异步完成必须匹配选择代数及数据对象，旧焊缝/旧选项不得覆盖新视图。复核三图各自色标，界面明确提示不可按颜色跨图比数值。

算法依据：OpenCV Sobel derivatives https://docs.opencv.org/4.x/d2/d2c/tutorial_sobel_derivatives.html ；Laplace operator https://docs.opencv.org/4.x/d5/db5/tutorial_laplace_operator.html 。本项目额外按物理间距归一化并保留导数符号/缺测。

## 二维/三维导数贴图同步（2026-11-05 当前规则）

替代此前“二维求导不改变三维纹理”。界面texture选项改名为“同步二维图像”。用户切换二维层时自动选择该模式并保存视图偏好；原图、强度/高度一二阶、X/Y/xy均适用。之后手动切三维区域色/高度色/偏差色仍保持独立；异步层加载完成不能强行改回texture模式。

ReferenceView.setTextureImage、CloudView.setTextureImages接收与二维完全相同的已解码Image；复核仅使用reference/current两张基准栅格图，不用original实测原图替代current。尺寸先校验，复核校验成对完成后才更新任何map；无效图片保留原map。只更新已有map.image及纹理版本，不重建几何/UV、不改变相机/截面/ROI或原始数据。相同image重复设置不增加上传版本，减少重绘负担；切换数据时按既有dispose释放map。

加载期间二维/三维都先回原图，成功后同一JS轮次更新两边；失败两边保留原图。既有选择代数/数据对象检查继续拦截过期响应。dataset.layer/textureLayer标记已实际加载的层，不将请求中的层冒充已加载。复核三维说明同步显示所选导数种类、单位与色标，仍提示逐图自适应。

## 边界增强预览（2026-11-05）

现有两个图像层GET接口增加可选mode=derivative|edge，默认derivative保持原始一/二阶数值与渲染。edge仅允许source=intensity/order=1/direction=x；其他组合或未知mode报ValueError→HTTP400。浏览器键intensity:1:x:edge，选项放在原图之后的推荐入口；原始导数移到诊断optgroup，既有值保留。

edge_field直接从原分辨率强度计算：σX=.15/sx像素、σY=.60/sy像素，Gaussian核半径ceil(3σ)，常数边界。对有限样本分子/权重分别模糊再除权重，避免把NaN当零引出边界；归一化覆盖≥98%且中心3×3源数据连续有效才显示，源缺测保持透明。只在派生显示中使用邻域归一化，不填补或改写原始测量。取Sobel一阶X绝对幅值、1/(8*sx)归一化；P50以下压黑/P98以上饱和，gamma=.75，常量对比差退化为黑。结果单位强度单位/mm，range表示显示P50–P98，不是分割阈值。返回mode=edge及平滑/非自动分割说明。

调用、二维/三维同步、原图回退和异步代数保护沿用；相机、根线、ROI、统计不变。该预览不输出焊缝类别/边界标签，板材外边/反光仍可增强。算法接口依据OpenCV Gaussian/Sobel官方文档；.15/.60mm是当前显示参数，不是经过工业标定的检测标准。

## 图像对照比例 / 真实比例（2026-11-05 当前显示层）

三维基础geometry及scanToWorld原始毫米映射不变。新增显示根组：基准displayGroup包含surface/guides/handles/marker，复核group包含全部图元。图像模式根组scale=(1,1,sx/sy)，真实模式=(1,1,1)；world Z在本软件是扫描轴，物理高度仍在world Y且系数始终1。所有点/纹理/伪彩/根线/ROI/截面统一变换，UV、rawSurface及高度色标不变。只匹配图像面的纵横比，仍有透视和自由旋转，不是对齐屏幕像素或新的配准。

fitCamera按同一个scanScale计算显示点包围范围及视锥约束，不修改位置buffer。模式切换保留当前观察方向，按新显示范围适应窗口；复位使用原默认方向。手柄getWorldPosition后投影/命中，扫描范围拖动按deltaWorldZ/(sy*scanScale)还原原始行号，横向毫米及原高度不变。点击仍通过raw rows/原UV回算。用户编辑ROI才走既有变更流程，模式切换不调用参数修改/保存。

基准ratio3d保存在项目浏览器工作区，复核独立存weldbench.detail.ratio3d；缺失/未知默认image，physical明确选择真实比例。下拉与所有着色模式独立。后端API/源文件/项目JSON/批次快照/分析/报告均未改。

## 图像对照视野联动（2026-11-05）

共享状态为原始图像坐标centerCol、centerRow与纵向可见spanRows，画布原点由画布尺寸和scale=height/spanRows换算。RoiEditor限制到原有0.5–32倍，复核0.5–16倍；限幅保留中心。基准二维与三维双向联动；复核reference/current二维及三维共用状态，original原始实测不参与。定位、适应窗口、复位通过同一状态更新。切换图层不重置视野，新数据清理旧状态。

CameraImageViewport只移动相机与OrbitControls.target，以原始sx、sy和既有scanScale换算显示位置；焦点高度取实际表面样本。三维轨道距离变化映射spanRows，target的X/Z变化映射原始行列；纯旋转不改变二维视野。二维驱动相机时抑制回调并清除残余阻尼；代数检查丢弃已过期的相机change微任务，调用层防反馈循环。ResizeObserver重新应用当前视野。真实比例下相机联动禁用，切回图像模式以当前二维视野为准。

两页画布/三维容器的dataset.centerCol/centerRow/spanRows只用于标记显示视野。状态不是新的标定或配准，透视与自由旋转仍会造成屏幕投影差异。原始geometry/UV、ROI、根线、选行和所有分析/测量参数均保持，后端接口和项目文件不变。

视野联动可显式取消，缺省开启。基准浏览器项目工作区viewportLinked、复核weldbench.detail.viewportLinked保存偏好，不写后端配置。关闭时View.setViewportLinked清除共享相机状态及过期回调，既不移动相机，也不改变二维视野；resize不再重套旧视野。二维/三维事件、复位联动、复核reference/current共享均受开关约束。重新开启清除旧共享状态，以当前二维（复核为reference）重新同步。physical下开关禁用，偏好保留；切回image时按该偏好执行。截面选行、根线与ROI对应仍共用原坐标，不受视野开关影响。


## Windows桌面调试宿主（Phase17）

WeldBench.exe是.NET Framework winexe入口，定位同目录项目虚拟环境的pythonw，运行weldbench.devhost。当前不捆绑Python/Open3D，不是独立便携包。桌面使用pywebview 6.2.1与EdgeChromium，禁止外部浏览器新窗口（复核入口在当前内嵌窗口打开），启用下载，持久WebView2 profile在.desktop-profile。没有从页面暴露新的任意进程执行桥接API；菜单只提供工作台、刷新、重启、日志及退出。

桌面宿主按端口持有Windows文件锁，重复运行通过本地唤起请求文件激活原窗口；独立后端子进程通过stdin stop/EOF请求关停，不提供HTTP关停接口。managed模式先标记draining、拒绝新的业务请求/写入，shutdown停止接受连接，server_close等待已接收的HTTP请求，然后等待projects.active中的批次完成。宿主仅管理自己启动的Popen，不接管或关闭占端口的其他服务。Windows venv重定向进程的pid与实际worker可能不同，使用每次启动的新session ID确认服务归属。

/api/runtime只读返回应用、根目录、pid、managed及serverId。/api/dev/status只读返回开发启用状态、serverId、web目录mtime/size修订、请求/批次繁忙及draining状态。普通手动服务enabled=false，前端停止轮询。EXE开启autoReload时，前端1500ms轮询检测Web文件/后端实例变化；输入/拖动/请求/批次繁忙时推迟自动刷新并提供提示。后端*.py变化防抖1.2秒，compile检查后才请求旧worker退出；非法源码保留旧worker，日志可见。请求/批次排空前不强杀进程。源码缓存通过不写入且独立pycache prefix避免误读旧的项目字节码。

仅是开发重载：配置、宿主自身和EXE变化需重开，浏览器内存视图可能重置；草稿沿用原pagehide/input机制。源扫描目录只读，项目配置/分析算法不因桌面化改变。


### 桌面布局与字号

workspace.css在style.css/projects.css之后加载，为两个入口统一提供可读字号、控件尺寸和全宽主区。编辑页用flex/grid分配窗口剩余高度，原始二维canvas和三维容器尺寸变化仍通过既有ResizeObserver处理；不改变canvas坐标、UV、相机或分析比例。配置列360–420px、低频设置内部滚动、底部保存固定；窗口窄时回流。样式变化由既有开发重载发布，不修改项目JSON、源数据、桌面系统DPI或Windows设置。
