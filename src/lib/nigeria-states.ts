export const NIGERIAN_STATES = [
  ['ABIA', 'Abia'], ['ADAMAWA', 'Adamawa'], ['AKWA IBOM', 'Akwa Ibom'],
  ['ANAMBRA', 'Anambra'], ['BAUCHI', 'Bauchi'], ['BAYELSA', 'Bayelsa'],
  ['BENUE', 'Benue'], ['BORNO', 'Borno'], ['CROSS RIVER', 'Cross River'],
  ['DELTA', 'Delta'], ['EBONYI', 'Ebonyi'], ['EDO', 'Edo'],
  ['EKITI', 'Ekiti'], ['ENUGU', 'Enugu'], ['GOMBE', 'Gombe'],
  ['IMO', 'Imo'], ['JIGAWA', 'Jigawa'], ['KADUNA', 'Kaduna'],
  ['KANO', 'Kano'], ['KATSINA', 'Katsina'], ['KEBBI', 'Kebbi'],
  ['KOGI', 'Kogi'], ['KWARA', 'Kwara'], ['LAGOS', 'Lagos'],
  ['NASARAWA', 'Nasarawa'], ['NIGER', 'Niger'], ['OGUN', 'Ogun'],
  ['ONDO', 'Ondo'], ['OSUN', 'Osun'], ['OYO', 'Oyo'],
  ['PLATEAU', 'Plateau'], ['RIVERS', 'Rivers'], ['SOKOTO', 'Sokoto'],
  ['TARABA', 'Taraba'], ['YOBE', 'Yobe'], ['ZAMFARA', 'Zamfara'],
  ['FCT', 'FCT · Abuja']
] as const;

export type NigerianStateCode = (typeof NIGERIAN_STATES)[number][0];
export type NigerianStateLabel = (typeof NIGERIAN_STATES)[number][1];
