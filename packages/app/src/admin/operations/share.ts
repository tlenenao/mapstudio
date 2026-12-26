// Down: 99.6 % is not every time. Rounded first: 0.58 * 100 is a little less than 58.
export const shareOf = (part: number) => `${Math.floor(Number((part * 100).toFixed(6)))} %`;
