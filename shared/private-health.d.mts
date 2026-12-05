type Bracket = { upTo: number | null; rate: number };

export type PrivateHealthSet = {
  fy: string;
  mlsSinglesTiers: Bracket[];
  privateHealth?: {
    mlsFamilyTiers: Bracket[];
    mlsFamilyChildIncrement: number;
    lhc: {
      loadingPerYear: number;
      loadingFreeAge: number;
      maxLoading: number;
      removedAfterContinuousYears: number;
    };
  };
};

export type MlsTier = { upTo: number; rate: number };

export type MlsInput = {
  income: number;
  partnerIncome?: number;
  family?: boolean;
  dependentChildren?: number;
  hasHospitalCover?: boolean;
};

export type MlsResult = {
  fy: string;
  family: boolean;
  incomeForTier: number;
  threshold: number;
  tiers: MlsTier[];
  tier: number;
  rate: number;
  surcharge: number;
};

export type MlsPremiumComparison = {
  mls: MlsResult;
  mlsWithoutCover: number;
  basePremium: number;
  loadingRate: number;
  loadingAmount: number;
  premiumWithLoading: number;
  loadingRemovedAfterYears: number;
};

export function mlsTiersFor(
  set: PrivateHealthSet,
  opts?: { family?: boolean; dependentChildren?: number },
): MlsTier[];

export function computeMls(input: MlsInput, set: PrivateHealthSet): MlsResult;

export function lhcLoadingRate(ageOnJuly1: number, set: PrivateHealthSet): number;

export function compareMlsWithPremium(
  input: MlsInput & { age: number; annualPremium: number },
  set: PrivateHealthSet,
): MlsPremiumComparison;
