export const tiers = ["入门", "基础", "核心", "进阶实践"];

export const courses = [
  {
    id: "demo-math", title: "应用数学", tier: 0, field: "math",
    description: "为图形、力学和数值模拟准备微积分与线性代数工具。",
    chapters: [
      ["calculus", "微积分", ["变化率与导数", "积分与面积", "一阶微分方程"]],
      ["vectors", "向量与矩阵", ["点积与投影", "线性变换", "特征值"]],
    ],
  },
  {
    id: "demo-code", title: "程序设计入门", tier: 0, field: "computing",
    description: "把小问题拆成函数，并用数据结构表达状态。",
    chapters: [
      ["control", "控制流程", ["条件分支", "循环", "边界情况"]],
      ["data", "数据与函数", ["数组与映射", "参数与返回值", "最小测试用例"]],
    ],
  },
  {
    id: "demo-mechanics", title: "经典力学", tier: 1, field: "circuits",
    requires: ["demo-math"],
    description: "用力、动量与能量解释运动和振动。",
    chapters: [
      ["motion", "运动与受力", ["牛顿第二定律", "动量与冲量", "受力分析"]],
      ["springs", "弹簧与阻尼", ["胡克定律", "阻尼振动", "平衡位置"]],
    ],
  },
  {
    id: "demo-graphics", title: "二维图形编程", tier: 1, field: "computing",
    requires: ["demo-code", "demo-math"],
    description: "用坐标和变换绘制能缩放与平移的图形。",
    chapters: [
      ["coordinates", "坐标与变换", ["局部坐标与世界坐标", "缩放与平移", "逆变换"]],
      ["canvas", "画布与合成", ["路径绘制", "图层顺序", "透明度合成"]],
    ],
  },
  {
    id: "demo-numerics", title: "数值方法", tier: 2, field: "math",
    requires: ["demo-code", "demo-math"],
    description: "将连续模型离散化，检验步长与误差之间的关系。",
    chapters: [
      ["timesteps", "时间积分", ["前向欧拉法", "固定时间步", "时间离散误差"]],
      ["grid", "网格与边界", ["离散梯度", "守恒通量", "稳定性条件"]],
    ],
  },
  {
    id: "demo-fluid", title: "流体可视化", tier: 3, field: "circuits",
    requires: ["demo-mechanics", "demo-numerics", "demo-graphics"],
    description: "用流场、示踪粒子和浓度呈现流体绕过障碍物的过程。",
    chapters: [
      ["transport", "对流与扩散", ["速度场", "浓度梯度", "佩克莱数"]],
      ["wake", "绕流与尾迹", ["障碍物边界", "示踪粒子", "尾迹浓度"]],
    ],
  },
  {
    id: "demo-data", title: "数据分析基础", tier: 1, field: "computing",
    requires: ["demo-code"],
    description: "把原始表格整理成可比较的数据，并用统计量描述它们的分布。",
    chapters: [
      ["clean", "数据清洗", ["缺失值处理", "异常值识别", "单位与类型"]],
      ["describe", "描述统计", ["均值与中位数", "方差与分位数", "相关系数"]],
    ],
  },
  {
    id: "demo-signal", title: "信号与采样", tier: 2, field: "math",
    requires: ["demo-math", "demo-numerics"],
    description: "从连续信号中取样，并判断采样与滤波引入的失真。",
    chapters: [
      ["sampling", "采样与重建", ["奈奎斯特频率", "混叠现象", "插值重建"]],
      ["smoothing", "滤波与平滑", ["移动平均", "频率响应", "相位延迟"]],
    ],
  },
  {
    id: "demo-interaction", title: "交互与无障碍", tier: 3, field: "humanities",
    requires: ["demo-graphics", "demo-code"],
    description: "让图谱在键盘、触屏和减少动态效果的偏好下依然可用。",
    chapters: [
      ["focus", "焦点与键盘", ["焦点顺序", "键盘可达", "朗读提示"]],
      ["motion", "动效与偏好", ["减少动态效果", "缓动与时长", "状态反馈"]],
    ],
  },
];

export const foundationCourseIds = courses.map(({ id }) => id);
export const legacyPoints = [];

export const chapterPrerequisites = [
  ["demo-math:calculus", "demo-mechanics:motion"],
  ["demo-math:vectors", "demo-graphics:coordinates"],
  ["demo-code:data", "demo-graphics:canvas"],
  ["demo-math:calculus", "demo-numerics:timesteps"],
  ["demo-code:control", "demo-numerics:timesteps"],
  ["demo-mechanics:motion", "demo-fluid:transport"],
  ["demo-numerics:grid", "demo-fluid:transport"],
  ["demo-graphics:canvas", "demo-fluid:wake"],
  ["demo-code:data", "demo-data:clean"],
  ["demo-math:vectors", "demo-data:describe"],
  ["demo-numerics:timesteps", "demo-signal:sampling"],
  ["demo-data:clean", "demo-signal:smoothing"],
  ["demo-signal:smoothing", "demo-fluid:transport"],
  ["demo-code:control", "demo-interaction:focus"],
  ["demo-graphics:canvas", "demo-interaction:motion"],
];
