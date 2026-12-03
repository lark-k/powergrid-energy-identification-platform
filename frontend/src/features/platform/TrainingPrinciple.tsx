import "./trainingPrinciple.css";

export const trainingSteps = ["数据采集", "质量校验", "特征构建", "训练样本生成", "模型训练"];

function StageDrawing({index}: {index:number}) {
  const waves = "2,25 10,25 14,20 21,23 28,8 35,30 40,20 47,23 54,16 60,18 68,9 75,14 86,14";
  const drawing = [
    <><path className="tp-grid" d="M2 8H86M2 19H86M2 30H86M16 3V34M44 3V34M72 3V34"/>
      <polyline points={waves}/><circle cx="68" cy="9" r="2.3" className="tp-dot"/></>,
    <><path className="tp-grid" d="M2 30H86"/><path d="m3 25 12 -5 9 4 9 -13m19 5 9 6 12 -13 11 3"/>
      <path d="m33 11 19 5" className="tp-interpolate"/>{[[3,25],[15,20],[24,24],[33,11],[52,16],[61,22],[73,9],[84,12]].map(([cx,cy])=><circle key={cx} cx={cx} cy={cy} r="2" className="tp-dot"/>)}</>,
    <><rect x="13" y="3" width="49" height="21" rx="2" className="tp-layer"/><rect x="20" y="8" width="49" height="21" rx="2" className="tp-layer"/>
      <rect x="27" y="13" width="49" height="21" rx="2" className="tp-layer"/><path d="M39 14v19m12-19v19m12-19v19m-35-10h47" className="tp-matrix"/></>,
    <><path d="M4 7h25l8 11h15"/><path d="M4 29h25l8-11" className="tp-label-wire"/>
      <rect x="53" y="9" width="29" height="18" rx="3" className="tp-layer"/><path d="m58 18 5 4 12-10"/>
      <circle cx="5" cy="7" r="3" className="tp-dot"/><circle cx="5" cy="29" r="3" className="tp-label-dot"/></>,
    <><path className="tp-grid" d="M7 3v28h77"/><path d="m12 28 65-22"/>
      {[[19,23],[27,26],[33,16],[44,20],[49,12],[60,16],[71,6]].map(([cx,cy])=><circle key={cx} cx={cx} cy={cy} r="2" className="tp-label-dot"/>)}</>,
  ];
  return <svg className="tp-drawing" aria-hidden="true" viewBox="0 0 88 37">{drawing[index]}</svg>;
}

export function TrainingPrinciple({step, minutes, interpolate, onStep}: {
  step:number; minutes:number; interpolate:boolean; onStep:(step:number)=>void;
}) {
  const captions = ["总开有功 P(t)", interpolate ? "短缺口插值" : "有效读数", minutes + " 分钟滑窗", "特征 X + 标签 y", "光伏出力 ŷ"];
  return <figure className="training-principle">
    <figcaption className="tp-caption"><h2>模型训练原理</h2><span>光伏功率分离</span>
      <div className="tp-legend"><i/>总开输入 <i/>光伏实测</div>
    </figcaption>
    <nav className="tp-flow" aria-label="离线训练步骤">{trainingSteps.map((name, i) =>
      <button key={name} aria-label={(i+1)+" "+name} aria-current={step === i ? "step" : undefined} onClick={()=>onStep(i)}>
        <StageDrawing index={i}/><strong><span>{i+1}</span>{i===3?"样本生成":name}</strong><small>{captions[i]}</small>
      </button>)}</nav>
  </figure>;
}
