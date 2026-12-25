// Only keys are saved. Both the picker and the invitation use these engraved paths.
export const eventIcons = {
  ceremony: 'M29 27A12 12 0 1 1 5 27A12 12 0 1 1 29 27 M43 27A12 12 0 1 1 19 27A12 12 0 1 1 43 27 M17 15L10 8L13 4H21L24 8Z M10 8H24 M8 27Q8 21 14 19 M40 27Q40 33 34 35 M34 6Q34 11 39 11Q34 11 34 16Q34 11 29 11Q34 11 34 6Z',
  dinner: 'M3 33H45Q43 38 36 38H12Q5 38 3 33Z M6 33A18 18 0 0 1 42 33 M11 28Q13 22 19 20 M24 15V12 M21 9A3 3 0 1 0 27 9A3 3 0 1 0 21 9 M14 41H34 M35 6L35 11 M32.5 8.5H37.5',
  drinks: 'M12 7L23 11L18 23Q14 31 9 23Q8 20 12 7Z M11 15L20 18 M13 26L8 40 M3 38L13 42 M36 7L25 11L30 23Q34 31 39 23Q40 20 36 7Z M37 15L28 18 M35 26L40 40 M45 38L35 42 M24 6V2 M20 6L18 4 M28 6L30 4',
  music: 'M17 35V13L39 6V29 M17 19L39 12 M17 35C17 27 3 32 5 39C7 45 17 41 17 35 M39 29C39 21 25 26 27 33C29 39 39 35 39 29 M8 8Q8 14 13 14Q8 14 8 20Q8 14 3 14Q8 14 8 8Z M37 39H43M40 36V42',
  flower: 'M24 39Q8 40 3 20Q17 22 24 39Q31 22 45 20Q40 40 24 39Z M24 39Q7 24 24 5Q41 24 24 39Z M15 24L10 11L17 15 M33 24L38 11L31 15 M24 39V20 M14 43H34',
  cake: 'M4 41H44 M7 41V28Q7 25 10 25H38Q41 25 41 28V41 M13 25V16Q13 14 16 14H32Q35 14 35 16V25 M7 29Q11 38 15 29Q20 38 24 29Q28 38 33 29Q37 38 41 29 M13 18Q18 25 24 18Q30 25 35 18 M24 14C7 4 21 0 24 7C27 0 41 4 24 14Z M12 37H36',
  photos: 'M5 17Q5 14 8 14H15L19 9H29L33 14H40Q43 14 43 17V36Q43 39 40 39H8Q5 39 5 36Z M34 26A10 10 0 1 1 14 26A10 10 0 1 1 34 26 M18 26Q18 20 24 20 M37 19H40 M8 10H12 M5 22H10V35H5 M37 4V10M34 7H40',
  speeches: 'M16 12A8 8 0 0 1 32 12V22A8 8 0 0 1 16 22Z M11 18V22A13 13 0 0 0 37 22V18 M24 35V39Q23 43 15 43H33Q25 43 24 39 M16 12H21M16 17H21M16 22H21M27 12H32M27 17H32M27 22H32 M37 10L41 6M39 14H44',
  travel: 'M9 21Q12 7 18 7H30Q36 7 39 21 M5 34V25Q5 20 12 20H36Q43 20 43 25V34Z M7 34V38Q7 42 14 40V34 M34 34V40Q41 42 41 38V34 M15 27A3 3 0 1 1 9 27A3 3 0 1 1 15 27 M39 27A3 3 0 1 1 33 27A3 3 0 1 1 39 27 M20 26H28M20 29H28 M24 7V20 M4 17H10 M38 17H44',
  breakfast: 'M6 18H36Q36 36 21 37Q6 36 6 18Z M35 22C47 14 46 31 32 30 M3 37H42Q39 41 29 41H14Q6 41 3 37 M14 14C8 9 18 8 14 5 M21 14C15 9 25 8 21 3 M28 14C22 9 32 8 28 5 M10 22Q11 28 15 30'
};

export function eventIconKey(key) {
  return typeof key === 'string' && Object.hasOwn(eventIcons, key) ? key : '';
}

export function resolveEventIcon({title, icon}) {
  if (eventIconKey(icon)) return icon;
  if (/dinner|lunch|brunch|banquet|feast|meal/i.test(title)) return 'dinner';
  if (/cocktail|drink|toast|champagne/i.test(title)) return 'drinks';
  if (/ceremony|vows|rings|wedding|engagement/i.test(title)) return 'ceremony';
  if (/dance|dancing|music|party/i.test(title)) return 'music';
  if (/cake/i.test(title)) return 'cake';
  if (/photo|portrait/i.test(title)) return 'photos';
  if (/speech/i.test(title)) return 'speeches';
  if (/shuttle|transport|pick.?up|travel/i.test(title)) return 'travel';
  if (/breakfast|coffee/i.test(title)) return 'breakfast';
  return 'flower';
}
