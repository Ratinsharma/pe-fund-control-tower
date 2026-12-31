/**
 * The one caveat every export carries, verbatim. Arithmetic was checked on
 * entered terms and amounts only; facts only the GP/administrator knows
 * (undisclosed income, waivers, write-downs, other investors' side letters)
 * cannot be verified from LP-visible inputs.
 */
export const GP_ONLY_CAVEAT = "GP-only facts not verified";

export const GP_ONLY_CAVEAT_SENTENCE =
  `${GP_ONLY_CAVEAT}: arithmetic was checked only on the terms and amounts entered. ` +
  "Undisclosed portfolio-company income, fee waivers, write-downs and other investors' " +
  "side letters cannot be verified from LP-visible inputs.";
