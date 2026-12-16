'use client';

import { useMemo, useState } from 'react';
import {
  ComposedChart, Area, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine,
} from 'recharts';
import { UserInput, PensionStrategy } from '@/lib/taxCalculator';
import {
  runMonteCarlo, requiredMonthlyContribution, RISK_PROFILES, RiskProfile, MonteCarloInput,
} from '@/lib/monteCarlo';

interface Props {
  input: UserInput;
  strategy: PensionStrategy;
}

function fmt(n: number) {
  if (Math.abs(n) >= 100000000) return `${(n / 100000000).toFixed(1)}억원`;
  if (Math.abs(n) >= 10000) return `${Math.round(n / 10000).toLocaleString()}만원`;
  return `${Math.round(n).toLocaleString()}원`;
}

function fmtAxis(n: number) {
  if (n >= 100000000) return `${(n / 100000000).toFixed(0)}억`;
  if (n >= 10000) return `${Math.round(n / 10000)}만`;
  return `${n}`;
}

// 만원 단위로 입력받고 원 단위로 돌려주는 작은 입력칸
function ManWonField({ label, value, onChange, hint }: {
  label: string; value: number; onChange: (v: number) => void; hint?: string;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-slate-600">{label}</span>
      <div className="relative">
        <input
          type="text"
          inputMode="numeric"
          value={value > 0 ? String(Math.round(value / 10000)) : ''}
          placeholder="0"
          onChange={e => {
            const digits = e.target.value.replace(/[^0-9]/g, '');
            onChange(digits === '' ? 0 : Number(digits) * 10000);
          }}
          className="w-full px-3 py-2 pr-12 text-sm border border-slate-200 rounded-lg text-right font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">만원</span>
      </div>
      {hint && <span className="text-[11px] text-slate-400">{hint}</span>}
    </label>
  );
}

function rateColor(rate: number) {
  if (rate >= 0.85) return { text: 'text-green-600', bg: 'from-green-500 to-emerald-600', label: '안정적' };
  if (rate >= 0.65) return { text: 'text-amber-600', bg: 'from-amber-500 to-orange-500', label: '보완 필요' };
  return { text: 'text-red-600', bg: 'from-red-500 to-rose-600', label: '위험' };
}

export default function MonteCarloPanel({ input, strategy }: Props) {
  const defaultContribution = Math.round((strategy.totalPensionContribution / 12 + input.existingPension) / 10000) * 10000;

  const [risk, setRisk] = useState<RiskProfile>('balanced');
  const [retirementAge, setRetirementAge] = useState(65);
  const [lifeExpectancy, setLifeExpectancy] = useState(90);
  const [monthlyContribution, setMonthlyContribution] = useState<number | null>(null);
  const [targetSpending, setTargetSpending] = useState<number | null>(null);
  const [publicPension, setPublicPension] = useState(800000);
  const [currentBalance, setCurrentBalance] = useState(0);

  const contribution = monthlyContribution ?? defaultContribution;
  const spending = targetSpending ?? Math.round((input.monthlyExpenses * 0.7) / 10000) * 10000;

  const mcInput: MonteCarloInput = useMemo(() => ({
    currentAge: input.age,
    retirementAge: Math.max(retirementAge, input.age + 1),
    lifeExpectancy,
    currentBalance,
    monthlyContribution: contribution,
    monthlyTargetSpending: spending,
    monthlyPublicPension: publicPension,
    risk,
  }), [input.age, retirementAge, lifeExpectancy, currentBalance, contribution, spending, publicPension, risk]);

  const result = useMemo(() => runMonteCarlo(mcInput), [mcInput]);
  const plus10 = useMemo(
    () => runMonteCarlo({ ...mcInput, monthlyContribution: contribution + 100000 }).successRate,
    [mcInput, contribution],
  );
  const delay2 = useMemo(
    () => runMonteCarlo({ ...mcInput, retirementAge: mcInput.retirementAge + 2 }).successRate,
    [mcInput],
  );
  const required90 = useMemo(() => requiredMonthlyContribution(mcInput, 0.9), [mcInput]);

  const color = rateColor(result.successRate);
  const pct = (r: number) => `${Math.round(r * 100)}%`;

  const chartData = result.bands.map(b => ({
    age: b.age,
    base: b.p10,
    band: Math.max(0, b.p90 - b.p10),
    p50: b.p50,
    p10: b.p10,
    p90: b.p90,
  }));

  return (
    <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-100 space-y-5">
      <div>
        <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
          <span className="w-8 h-8 bg-indigo-100 text-indigo-600 rounded-lg flex items-center justify-center text-sm">🎲</span>
          노후 성공 확률 (몬테카를로)
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          시장 수익률과 물가를 무작위로 바꿔가며 1,000가지 미래를 시뮬레이션합니다. 모든 금액은 현재 가치 기준이며,
          인출 시 연금소득세(5.5%/4.4%/3.3%)와 연 1,500만원 초과 시 16.5% 분리과세를 반영합니다.
        </p>
      </div>

      {/* 결과 요약 */}
      <div className={`bg-gradient-to-br ${color.bg} rounded-xl p-5 text-white`}>
        <p className="text-sm opacity-90">{lifeExpectancy}세까지 연금 자산이 바닥나지 않을 확률</p>
        <div className="flex items-end gap-3 mt-1">
          <p className="text-5xl font-bold">{pct(result.successRate)}</p>
          <span className="mb-2 text-xs bg-white/20 px-2 py-0.5 rounded-full">{color.label}</span>
        </div>
        <p className="text-xs opacity-80 mt-2">
          은퇴 시점 예상 자산(중앙값) {fmt(result.medianAtRetirement)} · 연간 인출 {fmt(result.annualWithdrawalGross)}
          (세후 {fmt(result.annualWithdrawalNet)}, 세율 {(result.pensionTaxRateAtStart * 100).toFixed(1)}%)
        </p>
        {result.medianDepletionAge && result.successRate < 1 && (
          <p className="text-xs opacity-80 mt-1">실패 시나리오에서는 보통 {result.medianDepletionAge}세 무렵 자산이 소진됩니다.</p>
        )}
      </div>

      {/* 개선 제안 */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 p-3">
          <p className="text-xs text-slate-500">월 10만원 더 납입하면</p>
          <p className="text-lg font-bold text-slate-800 mt-1">
            {pct(result.successRate)} → <span className={rateColor(plus10).text}>{pct(plus10)}</span>
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 p-3">
          <p className="text-xs text-slate-500">은퇴를 2년 늦추면</p>
          <p className="text-lg font-bold text-slate-800 mt-1">
            {pct(result.successRate)} → <span className={rateColor(delay2).text}>{pct(delay2)}</span>
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 p-3">
          <p className="text-xs text-slate-500">성공 확률 90%에 필요한 월 납입액</p>
          <p className="text-lg font-bold text-slate-800 mt-1">
            {required90 === null ? '월 1,000만원 초과' : required90 <= contribution ? '이미 달성 ✓' : fmt(required90)}
          </p>
        </div>
      </div>

      {/* 확률 밴드 차트 */}
      <div>
        <p className="text-sm font-semibold text-slate-700 mb-2">나이별 연금 자산 분포 (현재 가치)</p>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis dataKey="age" tick={{ fontSize: 11 }} tickFormatter={a => `${a}세`} interval="preserveStartEnd" />
              <YAxis tick={{ fontSize: 11 }} tickFormatter={fmtAxis} width={48} />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const d = payload[0].payload as typeof chartData[number];
                  return (
                    <div className="bg-white border border-slate-200 rounded-lg p-2 text-xs shadow-sm">
                      <p className="font-semibold mb-1">{d.age}세</p>
                      <p className="text-slate-500">상위 10%: {fmt(d.p90)}</p>
                      <p className="text-indigo-600 font-medium">중앙값: {fmt(d.p50)}</p>
                      <p className="text-slate-500">하위 10%: {fmt(d.p10)}</p>
                    </div>
                  );
                }}
              />
              <ReferenceLine x={mcInput.retirementAge} stroke="#94a3b8" strokeDasharray="4 4" label={{ value: '은퇴', fontSize: 11, fill: '#64748b' }} />
              <Area type="monotone" dataKey="base" stackId="band" stroke="none" fill="transparent" isAnimationActive={false} />
              <Area type="monotone" dataKey="band" stackId="band" stroke="none" fill="#c7d2fe" fillOpacity={0.7} isAnimationActive={false} />
              <Line type="monotone" dataKey="p50" stroke="#4f46e5" strokeWidth={2} dot={false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <p className="text-[11px] text-slate-400 mt-1">진한 선: 중앙값 · 음영: 하위 10%~상위 10% 범위</p>
      </div>

      {/* 시뮬레이션 조건 */}
      <div className="border-t border-slate-100 pt-4 space-y-4">
        <p className="text-sm font-semibold text-slate-700">시뮬레이션 조건</p>

        <div className="grid grid-cols-3 gap-2">
          {(Object.keys(RISK_PROFILES) as RiskProfile[]).map(k => (
            <button
              key={k}
              onClick={() => setRisk(k)}
              className={`rounded-lg px-2 py-2 text-left transition-all ${
                risk === k ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <p className="text-sm font-semibold">{RISK_PROFILES[k].label}</p>
              <p className={`text-[11px] ${risk === k ? 'text-indigo-100' : 'text-slate-400'}`}>{RISK_PROFILES[k].desc}</p>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-600">은퇴 나이: <b className="text-indigo-600">{retirementAge}세</b></span>
            <input type="range" min={50} max={75} value={retirementAge}
              onChange={e => setRetirementAge(Number(e.target.value))} className="w-full accent-indigo-600" />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-600">기대 수명: <b className="text-indigo-600">{lifeExpectancy}세</b></span>
            <input type="range" min={80} max={100} value={lifeExpectancy}
              onChange={e => setLifeExpectancy(Number(e.target.value))} className="w-full accent-indigo-600" />
          </label>
          <ManWonField label="은퇴 전 월 연금 납입액" value={contribution} onChange={setMonthlyContribution}
            hint="기본값: 연금 설계 탭의 IRP+연금저축 추천액 + 현재 납입액" />
          <ManWonField label="현재 적립된 연금 자산" value={currentBalance} onChange={setCurrentBalance} />
          <ManWonField label="은퇴 후 목표 월 생활비" value={spending} onChange={setTargetSpending}
            hint="기본값: 현재 월 생활비의 70%" />
          <ManWonField label="국민연금 예상 월 수령액" value={publicPension} onChange={setPublicPension}
            hint="국민연금공단 '내 연금 알아보기'에서 확인 가능" />
        </div>
      </div>
    </div>
  );
}
