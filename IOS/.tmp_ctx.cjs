const { createContext } = require('react');
const c = createContext(true);
console.log('keys:', Object.keys(c));
console.log('_currentValue:', c._currentValue);
console.log('typeof:', typeof c);
