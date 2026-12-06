// 合成记录，用于演示知识点、关系和掌握状态。
export const extraCourses = [];
export const extraChapters = [];
export const chapterParents = {};

export const learningNodes = [
  {
    id: "demo-math:calculus:derivative", parent: "demo-math:calculus",
    title: "导数与局部变化率", status: "independent",
    summary: "用差商的极限描述函数在一点附近的变化率。",
    question: "物体的位置函数已知，如何求某一时刻的速度？",
  },
  {
    id: "demo-mechanics:motion:newton", parent: "demo-mechanics:motion",
    title: "合力与加速度", status: "seen",
    summary: "合力的方向决定加速度的方向，合力的大小等于质量与加速度大小的乘积。",
    requires: ["demo-math:calculus:derivative"],
  },
  {
    id: "demo-graphics:coordinates:viewport", parent: "demo-graphics:coordinates",
    title: "视口与世界坐标", status: "unknown",
    summary: "将世界坐标乘以缩放倍率并加上视口偏移，得到画布中的坐标。",
  },
  {
    id: "demo-numerics:timesteps:euler", parent: "demo-numerics:timesteps",
    title: "前向欧拉一步", status: "assisted",
    summary: "以当前斜率乘时间步长估计状态增量。",
    requires: ["demo-math:calculus:derivative"],
  },
  {
    id: "demo-fluid:transport:peclet", parent: "demo-fluid:transport",
    title: "佩克莱数", status: "review",
    summary: "对流与扩散的相对强弱可用特征速度与特征长度的乘积除以扩散系数来描述。",
  },
  {
    id: "demo-fluid:wake:tracer", parent: "demo-fluid:wake",
    title: "示踪粒子与尾迹", status: "unknown",
    summary: "用粒子轨迹显示局部流向，用浓度场显示物质扩散。",
  },
  {
    id: "demo-data:clean:missing", parent: "demo-data:clean",
    title: "缺失值的处理", status: "independent",
    summary: "删除、插补或保留缺失记录，都会改变后续统计量的含义。",
    question: "某列有三成空值，直接删行和用中位数填充，结论会差在哪里？",
  },
  {
    id: "demo-data:describe:spread", parent: "demo-data:describe",
    title: "方差与分位数", status: "seen",
    summary: "方差衡量偏离均值的程度，分位数用位置描述分布形状，两者对异常值的敏感度不同。",
    question: "两组数据均值相同，为什么画出来的分布可能完全不同？",
    requires: ["demo-data:clean:missing"],
  },
  {
    id: "demo-signal:sampling:nyquist", parent: "demo-signal:sampling",
    title: "奈奎斯特频率", status: "unknown",
    summary: "采样率必须高于信号最高频率的两倍，否则波形会折叠成错误的低频。",
    question: "一段快速振荡的曲线被采成稀疏点后，如何判断它是真的慢还是发生了混叠？",
  },
  {
    id: "demo-signal:smoothing:window", parent: "demo-signal:smoothing",
    title: "移动平均窗口", status: "assisted",
    summary: "窗口越长曲线越平滑但延迟越明显，窗口越短则保留更多噪声。",
    question: "取 3 点平均和 9 点平均，同一个峰值的位置会偏移多少？",
    requires: ["demo-data:describe:spread"],
  },
  {
    id: "demo-interaction:focus:order", parent: "demo-interaction:focus",
    title: "焦点顺序", status: "review",
    summary: "焦点按文档顺序或显式指定的顺序前进，顺序错乱会让键盘用户迷路。",
    question: "只用 Tab 键走一遍页面，是否每个控件都按视觉顺序被访问到？",
  },
  {
    id: "demo-interaction:motion:reduce", parent: "demo-interaction:motion",
    title: "减少动态效果", status: "unknown",
    summary: "当系统声明偏好减少动态效果时，应关闭装饰性动画并保留必要的状态反馈。",
    question: "把动画时长改成 0 之后，哪些状态变化会变得无法察觉？",
  },
];

export const nextSteps = [
  {
    id: "demo-numerics:timesteps:step-size", parent: "demo-numerics:timesteps",
    title: "比较时间步长", requires: ["demo-numerics:timesteps:euler"],
    summary: "用两个时间步长模拟同一运动，比较相同终点时刻的结果。",
  },
  {
    id: "demo-data:describe:trend", parent: "demo-data:describe",
    title: "拟合趋势线", requires: ["demo-data:describe:spread"],
    summary: "先看清离散程度是否稳定，再谈用一条线概括整体走向。",
  },
  {
    id: "demo-signal:smoothing:cutoff", parent: "demo-signal:smoothing",
    title: "选择截止频率", requires: ["demo-signal:smoothing:window"],
    summary: "截止频率决定哪些波动被保留：设得太高等于没滤，设得太低会抹掉真实细节。",
  },
];

export const cardConnections = [
  ["demo-graphics:coordinates:viewport", "demo-fluid:wake:tracer", "association"],
  ["demo-fluid:transport:peclet", "demo-fluid:wake:tracer", "prerequisite"],
  ["demo-data:describe:spread", "demo-fluid:transport:peclet", "association"],
  ["demo-signal:sampling:nyquist", "demo-numerics:timesteps:euler", "association"],
  ["demo-signal:smoothing:window", "demo-fluid:transport:peclet", "prerequisite"],
];
