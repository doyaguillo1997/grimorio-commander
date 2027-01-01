// Barrel re-export for backwards compatibility across server, tests, and browser.
// Core calculation logic lives in modular files under ./store/calc/.
export {
  getMarketPrice,
  TOURNAMENT_FORMATS,
  getFormatMeta,
  calcMatchStructure,
  calcPrizeUnitPrice,
  roundUpToStep,
  parsePlace,
  MAX_PRIZE_MARGIN_PCT,
  calcPrizeMarginContribution,
  copyTierPrizes,
  getPlaceMultiplier,
  formatMoney,
  resolveActiveTierCutoff,
} from "./store/calc/primitives.mjs";

export {
  calcCedhDistribution,
  calcSwiss1v1Distribution,
  calcPayouts,
  calcBreakEvenSeries,
  calcCostAtPlayers,
  calcProfitTargetAdvice,
} from "./store/calc/distributions.mjs";

export {
  calcCreditPotAvailable,
  calcVoucherDistribution,
  solveCreditTournamentEquilibrium,
  buildCreditPrizeItems,
} from "./store/calc/credit.mjs";

export {
  CEDH_TOP_STAPLE_NAMES,
  isCedhStaple,
  isOldOrReservedCard,
  calcExampleCardCost,
  buildFormatExampleLists,
  buildCommanderExampleLists,
} from "./store/calc/examples.mjs";

export {
  calcTournament,
  buildTournamentRecord,
  calcTemporalInsights,
} from "./store/calc/tournament.mjs";
