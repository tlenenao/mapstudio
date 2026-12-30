/** Of the sign-out while a job goes on. */
export const leavingTexts = {
  title: 'Un travail est en cours.',
  text: (title: string) =>
    `« ${title} » peut continuer en votre nom pendant 2 h au plus, même après la déconnexion.`,
  goOn: 'Laisser continuer',
  cancel: 'Annuler le travail',
};
