const fs = require('fs');
let c = fs.readFileSync('src/components/log/DailyLogCard.tsx', 'utf8');
c = c.replace(/t\('log\.alreadyLogged'\)[^,]*,\s*'[^']*'\)/g, "'Already logged for this day.'");
c = c.replace(/t\('log\.undo'\)/g, "'Undo'");
fs.writeFileSync('src/components/log/DailyLogCard.tsx', c);
console.log('ok');
