// 몬테카를로 은퇴 시뮬레이션
// - 적립기: 매년 납입 + 무작위 실질수익률
// - 인출기: 목표 생활비 중 국민연금으로 부족한 금액을 사적연금에서 인출 (연금소득세 반영)
// - 모든 금액은 "현재 가치(실질)" 기준. 수익률은 명목수익률 - 물가상승률(둘 다 무작위)

export type RiskProfile = 'conservative' | 'balanced' | 'aggressive';

export const RISK_PROFILES: Record<RiskProfile, { label: string; mean: number; vol: number; desc: string }> = {
  conservative: { label: '안정형', mean: 0.035, vol: 0.05, desc: '예금·채권 위주 (기대 3.5%, 변동 5%)' },
  balanced: { label: '중립형', mean: 0.055, vol: 0.10, desc: '주식·채권 혼합 (기대 5.5%, 변동 10%)' },
  aggressive: { label: '공격형', mean: 0.075, vol: 0.16, desc: '주식 ETF 위주 (기대 7.5%, 변동 16%)' },
};

const INFLATION_MEAN = 0.025;
const INFLATION_VOL = 0.01;
const PRIVATE_PENSION_SEPARATE_LIMIT = 15000000; // 사적연금 연 1,500만원 초과 시 16.5% 분리과세(또는 종합과세)

export interface MonteCarloInput {
  currentAge: number;
  retirementAge: number;
  lifeExpectancy: number;
  currentBalance: number;          // 현재 적립된 연금 자산 (원)
  monthlyContribution: number;     // 은퇴 전 월 납입액 (원)
  monthlyTargetSpending: number;   // 은퇴 후 목표 월 생활비 (현재 가치, 원)
  monthlyPublicPension: number;    // 국민연금 예상 월 수령액 (현재 가치, 원)
  risk: RiskProfile;
  runs?: number;
  seed?: number;
}

export interface BandPoint {
  age: number;
  p10: number;
  p50: number;
  p90: number;
}

export interface MonteCarloResult {
  successRate: number;              // 0~1, 기대수명까지 자산이 고갈되지 않은 비율
  bands: BandPoint[];
  medianAtRetirement: number;
  annualWithdrawalNet: number;      // 연간 필요 인출액(세후)
  annualWithdrawalGross: number;    // 연간 인출액(세전, 70세 미만 기준)
  pensionTaxRateAtStart: number;
  medianDepletionAge: number | null; // 실패 시나리오들의 고갈 나이 중앙값
}

// 재현 가능한 난수 (렌더링마다 결과가 흔들리지 않도록 시드 고정)
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rand: () => number) {
  let u = 0;
  while (u === 0) u = rand();
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// 연금소득세율 (지방세 포함): 55~69세 5.5%, 70~79세 4.4%, 80세 이상 3.3%
export function pensionIncomeTaxRate(age: number) {
  if (age >= 80) return 0.033;
  if (age >= 70) return 0.044;
  return 0.055;
}

// 세후로 net을 받으려면 얼마를 인출해야 하는지 (연 1,500만원 초과 시 16.5% 분리과세 적용)
export function grossUpWithdrawal(net: number, age: number) {
  if (net <= 0) return { gross: 0, rate: pensionIncomeTaxRate(age) };
  const low = pensionIncomeTaxRate(age);
  const gross = net / (1 - low);
  if (gross <= PRIVATE_PENSION_SEPARATE_LIMIT) return { gross, rate: low };
  return { gross: net / (1 - 0.165), rate: 0.165 };
}

function percentile(sorted: Float64Array, p: number) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[idx];
}

export function runMonteCarlo(input: MonteCarloInput): MonteCarloResult {
  const runs = input.runs ?? 1000;
  const rand = mulberry32(input.seed ?? 20261216);
  const profile = RISK_PROFILES[input.risk];

  const startAge = input.currentAge;
  const retireAge = Math.max(input.retirementAge, startAge);
  const endAge = Math.max(input.lifeExpectancy, retireAge + 1);
  const years = endAge - startAge;

  const annualContribution = input.monthlyContribution * 12;
  const annualNet = Math.max(0, (input.monthlyTargetSpending - input.monthlyPublicPension) * 12);

  // 나이별 세전 인출액 미리 계산 (실질 기준이라 매년 동일, 세율만 나이별 변동)
  const grossByAge: number[] = [];
  for (let y = 0; y <= years; y++) grossByAge.push(grossUpWithdrawal(annualNet, startAge + y).gross);

  // balances[year][run]
  const balances: Float64Array[] = Array.from({ length: years + 1 }, () => new Float64Array(runs));
  let successes = 0;
  const depletionAges: number[] = [];

  for (let r = 0; r < runs; r++) {
    let bal = input.currentBalance;
    let depleted = false;
    balances[0][r] = bal;
    for (let y = 1; y <= years; y++) {
      const age = startAge + y;
      const nominal = profile.mean + profile.vol * normal(rand);
      const inflation = INFLATION_MEAN + INFLATION_VOL * normal(rand);
      const real = (1 + nominal) / (1 + inflation) - 1;

      if (age <= retireAge) {
        bal = bal * (1 + real) + annualContribution;
      } else {
        bal = bal * (1 + real) - grossByAge[y];
        if (bal <= 0 && !depleted) {
          depleted = true;
          depletionAges.push(age);
        }
        if (bal < 0) bal = 0;
      }
      balances[y][r] = bal;
    }
    if (!depleted) successes++;
  }

  const bands: BandPoint[] = balances.map((arr, y) => {
    const sorted = Float64Array.from(arr).sort();
    return {
      age: startAge + y,
      p10: percentile(sorted, 0.1),
      p50: percentile(sorted, 0.5),
      p90: percentile(sorted, 0.9),
    };
  });

  depletionAges.sort((a, b) => a - b);
  const retireIdx = retireAge - startAge;

  return {
    successRate: successes / runs,
    bands,
    medianAtRetirement: bands[retireIdx]?.p50 ?? 0,
    annualWithdrawalNet: annualNet,
    annualWithdrawalGross: grossUpWithdrawal(annualNet, retireAge + 1).gross,
    pensionTaxRateAtStart: grossUpWithdrawal(annualNet, retireAge + 1).rate,
    medianDepletionAge: depletionAges.length ? depletionAges[Math.floor(depletionAges.length / 2)] : null,
  };
}

// 목표 성공 확률을 달성하는 최소 월 납입액 (이분 탐색, 만원 단위로 반올림)
export function requiredMonthlyContribution(input: MonteCarloInput, target = 0.9): number | null {
  const test = (m: number) => runMonteCarlo({ ...input, monthlyContribution: m, runs: 400 }).successRate;
  let lo = 0;
  let hi = 10000000; // 월 1,000만원 상한
  if (test(hi) < target) return null;
  if (test(lo) >= target) return 0;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    if (test(mid) >= target) hi = mid;
    else lo = mid;
  }
  return Math.ceil(hi / 10000) * 10000;
}
