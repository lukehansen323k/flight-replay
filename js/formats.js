// Column dictionaries for log formats whose headers aren't the classic G3X "Label (unit)" style.
// Each entry maps a raw header to a display label that matches the G3X naming (so roles, charts
// and saved custom charts work across formats), plus optional role / transform hints.

const wrap360 = (v) => (Number.isFinite(v) ? ((v % 360) + 360) % 360 : v);

// Garmin "flight log" export (flyGarmin / Garmin Pilot / G3X Touch & G1000 NXi cloud logs):
// '#key=value' metadata, '#unit,unit,…' row, camelCase header row.
const GARMIN_FLIGHT = {
  timestamp: { label: 'UTC Timestamp' },
  localDate: { label: 'Date' },
  localTime: { label: 'Time' },
  utcOffset: { label: 'UTC Offset' },
  systemTime: { label: 'System Time', role: 'sysTime', unit: 'ms' },
  flightTime: { label: 'Flight Time Meter', counter: true },
  latitudePosition: { label: 'Latitude' },
  longitudePosition: { label: 'Longitude' },
  gpsWgs84Altitude: { label: 'GPS Altitude (WGS84)', role: 'gpsAlt', ellipsoidal: true },
  gpsAltitude: { label: 'GPS Altitude', role: 'gpsAlt' },
  indicatedBarometricAltitude: { label: 'Baro Altitude' },
  pressureAltitude: { label: 'Pressure Altitude' },
  selectedBarometricPressureSetting: { label: 'Baro Setting' },
  outsideAirTemperature: { label: 'Outside Air Temp' },
  indicatedAirspeed: { label: 'Indicated Airspeed' },
  groundSpeed: { label: 'GPS Ground Speed' },
  verticalSpeed: { label: 'Vertical Speed' },
  attitudePitchAngle: { label: 'Pitch' },
  attitudeRollAngle: { label: 'Roll' },
  lateralYAcceleration: { label: 'Lateral Acceleration' },
  verticalZAcceleration: { label: 'Normal Acceleration' },
  heading: { label: 'Magnetic Heading', transform: wrap360 },
  trueHeading: { label: 'True Heading', role: 'trueHdgCol', transform: wrap360 },
  trueTrack: { label: 'GPS Ground Track', transform: wrap360 },
  trueAirspeed: { label: 'True Airspeed' },
  navigationRadio1Frequency: { label: 'NAV1 Frequency' },
  horizontalCdi: { label: 'CDI Deflection' },
  windSpeed: { label: 'Wind Speed' },
  windDirection: { label: 'Wind Direction', transform: wrap360 }, // signed "from" angle → 0–360
  magneticVariation: { label: 'Magnetic Variation', varSign: +1 }, // true = magnetic + variation (West negative)
  autopilotState: { label: 'Autopilot State' },
  autopilotRollCommand: { label: 'AP Roll Command' },
  autopilotPitchCommand: { label: 'AP Pitch Command' },
  autopilotFlightDirectorRollCommand: { label: 'FD Roll Command' },
  autopilotFlightDirectorPitchCommand: { label: 'FD Pitch Command' },
  autopilotVerticalSpeedCommand: { label: 'AP Vertical Speed Command' },
  autopilotRollTorque: { label: 'AP Roll Servo Torque' },
  autopilotPitchTorque: { label: 'AP Pitch Servo Torque' },
  autopilotAltitudeCommand: { label: 'AP Altitude Command' },
  flightDirectorLateralMode: { label: 'FD Lateral Mode' },
  flightDirectorVerticalModel: { label: 'FD Vertical Mode' },
  flightDirectorVerticalMode: { label: 'FD Vertical Mode' },
  gpsFix: { label: 'GPS Fix Status' },
  onGroundState: { label: 'On Ground', role: 'onGround' },
  logIndex: { label: 'Log Index', counter: true },
  selectedHeading: { label: 'Selected Heading' },
  selectedAltitude: { label: 'Selected Altitude' },
  selectedVerticalSpeed: { label: 'Selected Vertical Speed' },
  selectedAirspeed: { label: 'Selected Airspeed' },
  yawDamperState: { label: 'Yaw Damper State' },
  flightDirectorTargetAltitude: { label: 'FD Target Altitude' },
  hobbsTime: { label: 'Hobbs', counter: true },
  e1TachTime: { label: 'Tach', counter: true },
  gpsTimeOfWeek: { label: 'GPS Time of Week' },
  gpsVelocityE: { label: 'GPS Velocity E' },
  gpsVelocityN: { label: 'GPS Velocity N' },
  gpsVelocityU: { label: 'GPS Velocity U' },
  gpsSats: { label: 'GPS Satellites' },
  aoa: { label: 'AOA' },
  densityAltitude: { label: 'Density Altitude' },
  heightAboveGround: { label: 'Height Above Ground' },
  transponderCode: { label: 'Transponder Code' },
  transponderMode: { label: 'Transponder Mode' },
  activeNavSource: { label: 'Active Nav Source' },
  navAnnunciation: { label: 'Nav Annunciation' },
  navCourse: { label: 'Nav Course' },
  horizontalCdiFullScale: { label: 'CDI Full Scale' },
  horizontalCdiScale: { label: 'CDI Scale' },
  afcsDisengage: { label: 'AFCS Disengage Reason' },
  autopilotRollTrimMotor: { label: 'AP Roll Trim Motor' },
  autopilotPitchTrimMotor: { label: 'AP Pitch Trim Motor' },
  yawDamperTorque: { label: 'Yaw Damper Servo Torque' },
  selectedAhrsSensor: { label: 'Selected AHRS' },
  selectedAdcSensor: { label: 'Selected ADC' },
  ahrs1Deviation: { label: 'AHRS1 Deviation' },
  ahrs1MagneticHeading: { label: 'AHRS1 Magnetic Heading', transform: wrap360 },
  ahrs1Pitch: { label: 'AHRS1 Pitch' },
  ahrs1Roll: { label: 'AHRS1 Roll' },
  ahrs1XAcceleration: { label: 'AHRS1 X Acceleration' },
  ahrs1YAcceleration: { label: 'AHRS1 Y Acceleration' },
  ahrs1ZAcceleration: { label: 'AHRS1 Z Acceleration' },
  adc1PressureAltitude: { label: 'ADC1 Pressure Altitude' },
  adc1BarometricAltitude: { label: 'ADC1 Baro Altitude' },
  adc1VerticalSpeed: { label: 'ADC1 Vertical Speed' },
  adc1IndicatedAirspeed: { label: 'ADC1 Indicated Airspeed' },
  adc1TrueAirspeed: { label: 'ADC1 True Airspeed' },
  standbyFlightDisplay1AhrsDeviation: { label: 'SFD1 AHRS Deviation' },
  flapPosition: { label: 'Flaps', unit: '°' },
  elevatorTrim: { label: 'Elevator Trim' },
  aileronTrim: { label: 'Aileron Trim' },
  rudderTrim: { label: 'Rudder Trim' },
  fuelLevel1: { label: 'Fuel Qty 1', role: 'fuelL' },
  fuelLevel2: { label: 'Fuel Qty 2', role: 'fuelR' },
  landingGearRetracted: { label: 'Gear Retracted' },
  crewAlertingSystemAlert: { label: 'CAS Alert' },
  trafficAlert: { label: 'Traffic Alert' },
  bestGlideAirport: { label: 'Best Glide Airport' },
  aircraftIdent: { label: 'Aircraft Ident' },
};

// Patterned names (engine N, cylinder N, …)
const GARMIN_FLIGHT_PATTERNS = [
  [/^engine(\d)CylinderHead(\d+)Temperature$/, (e, n) => ({ label: `${e === '1' ? '' : `E${e} `}CHT${n}` })],
  [/^engine(\d)ExhaustGasTemperature(\d+)$/, (e, n) => ({ label: `${e === '1' ? '' : `E${e} `}EGT${n}` })],
  [/^engine(\d)TurbineInletTemperature(\d*)$/, (e, n) => ({ label: `TIT${n || ''}` })],
  [/^engine(\d)FuelFlow$/, (e) => ({ label: e === '1' ? 'Fuel Flow' : `E${e} Fuel Flow` })],
  [/^engine(\d)FuelPressure$/, (e) => ({ label: e === '1' ? 'Fuel Press' : `E${e} Fuel Press` })],
  [/^engine(\d)OilTemperature$/, (e) => ({ label: e === '1' ? 'Oil Temp' : `E${e} Oil Temp` })],
  [/^engine(\d)OilPressure$/, (e) => ({ label: e === '1' ? 'Oil Press' : `E${e} Oil Press` })],
  [/^engine(\d)ManifoldPressure$/, (e) => ({ label: e === '1' ? 'Manifold Press' : `E${e} Manifold Press` })],
  [/^engine(\d)RevolutionsPerMinute$/, (e) => ({ label: e === '1' ? 'RPM' : `E${e} RPM` })],
  [/^engine(\d)PowerPercent$/, (e) => ({ label: e === '1' ? 'Engine Power' : `E${e} Engine Power` })],
  [/^engine(\d)Volts(\d)$/, (e, n) => ({ label: `Volts ${n}` })],
  [/^engine(\d)Amps(\d)$/, (e, n) => ({ label: `Amps ${n}` })],
  [/^engine(\d)CoolantTemperature$/, () => ({ label: 'Coolant Temp' })],
  [/^engine(\d)CarbTemperature$/, () => ({ label: 'Carb Temp' })],
  [/^engine(\d)GeneralPurposeAnalog(\d+)$/, (e, n) => ({ label: `Engine Analog ${n}` })],
  [/^engine(\d)GeneralPurposeDiscrete(\d+)$/, (e, n) => ({ label: `Engine Discrete ${n}` })],
  [/^fuelLevel(\d)$/, (n) => ({ label: `Fuel Qty ${n}` })],
];

const ACRONYMS = { Gps: 'GPS', Ahrs: 'AHRS', Adc: 'ADC', Cdi: 'CDI', Afcs: 'AFCS', Aoa: 'AOA', Ias: 'IAS', Tas: 'TAS', Oat: 'OAT', Egt: 'EGT', Cht: 'CHT', Rpm: 'RPM', Utc: 'UTC', Nav: 'Nav', Com: 'COM', Vs: 'VS' };

export function humanizeCamel(name) {
  const words = name.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/([0-9])([A-Za-z])/g, '$1 $2').split(/\s+/);
  return words.map((w, i) => {
    const W = w[0].toUpperCase() + w.slice(1);
    return ACRONYMS[W] || W;
  }).join(' ').replace(/^Engine 1 /, '');
}

export function isCamelHeader(fields) {
  const f = fields.map((s) => s.trim()).filter(Boolean);
  if (f.length < 5) return false;
  const camel = f.filter((s) => /^[a-z][a-zA-Z0-9]*$/.test(s)).length;
  return camel / f.length > 0.8;
}

export function mapGarminFlight(name) {
  if (GARMIN_FLIGHT[name]) return { ...GARMIN_FLIGHT[name] };
  for (const [re, fn] of GARMIN_FLIGHT_PATTERNS) {
    const m = name.match(re);
    if (m) return fn(...m.slice(1));
  }
  return { label: humanizeCamel(name) };
}

// Full-word unit names used by the Garmin flight-log export → short display units
export const WORD_UNITS = {
  feet: 'ft', knots: 'kt', 'feet per minute': 'fpm', degrees: '°', fahrenheit: '°F', celsius: '°C',
  'inches Hg': 'inHg', 'gallons per hour': 'gph', 'pounds per square inch': 'psi', 'rotations per minute': '',
  percent: '%', 'gravitational force': 'G', megahertz: 'MHz', 'meters per second': 'm/s', volts: 'V', amps: 'A',
  gallons: 'gal', hour: 'h', hours: 'h', sec: 's', seconds: 's', millisecond: 'ms', 'full scale deflection': 'FSD',
  enumeration: '', boolean: '', integer: '', text: '', ident: '', float: '', 'nautical miles': 'nm', 'parts per million': 'ppm',
  'YYYY-MM-DDThh:mm:ss.sssZ': '', '+/-hh:mm': '',
};
