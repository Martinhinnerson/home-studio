// Made-up answers of Home Assistant's energy/get_prefs, in the shapes of components/energy/data.py and websocket_api.py
// (home-assistant/core, read 2026-12-29).

/** As the newest has it: `sources` and `devices`, and the older keys beside them. */
const twoOf = (sources: any[], devices: any[]) => ({
  sources, devices, fixed_costs: [],
  energy_sources: sources.filter((s) => s.resource === 'electricity').map(({ resource: _, rate_config, ...s }) => ({ ...s, type: { meter: 'grid', production: 'solar', storage: 'battery' }[s.type as 'meter'], ...(rate_config ? { power_config: rate_config } : {}) })),
  device_consumption: devices.filter((d) => d.resource === 'electricity').map(({ resource: _, ...d }) => d),
});
const gridSource = { resource: 'electricity', type: 'meter', stat_energy_from: 'sensor.meter_in', stat_energy_to: 'sensor.meter_out', stat_cost: null, entity_energy_price: 'sensor.price', number_energy_price: null, stat_rate: 'sensor.meter_power' };

export const GRID_ONLY = twoOf([gridSource], []);
export const FULL = twoOf([
  gridSource,
  { resource: 'electricity', type: 'production', stat_energy_from: 'sensor.south_energy', stat_rate: 'sensor.south_power', config_entry_solar_forecast: null, name: 'South roof' },
  { resource: 'electricity', type: 'production', stat_energy_from: 'sensor.west_energy', stat_rate: 'sensor.west_power', config_entry_solar_forecast: null },
  { resource: 'electricity', type: 'storage', stat_energy_from: 'sensor.battery_out', stat_energy_to: 'sensor.battery_in', stat_rate: 'sensor.battery_power', stat_soc: 'sensor.battery_level', capacity: 10 },
  { resource: 'gas', type: 'meter', stat_energy_from: 'sensor.gas', stat_cost: null, entity_energy_price: null, number_energy_price: null },
], [
  { resource: 'electricity', stat_consumption: 'sensor.kitchen_energy', stat_rate: 'sensor.kitchen_power', name: 'Kitchen' },
  { resource: 'electricity', stat_consumption: 'sensor.oven_energy', stat_rate: 'sensor.oven_power', name: 'Oven', included_in_stat: 'sensor.kitchen_energy' },
  { resource: 'electricity', stat_consumption: 'sensor.pump_energy', stat_rate: 'sensor.pump_power' },
  { resource: 'water', stat_consumption: 'sensor.water' },
]);
/** Before there were power sensors: energy only, the grid with its flows in lists. */
export const OLD = {
  energy_sources: [
    { type: 'grid', flow_from: [{ stat_energy_from: 'sensor.meter_in', stat_cost: null, entity_energy_price: null, number_energy_price: 1.5 }], flow_to: [{ stat_energy_to: 'sensor.meter_out' }], cost_adjustment_day: 0 },
    { type: 'solar', stat_energy_from: 'sensor.south_energy', config_entry_solar_forecast: null },
    { type: 'battery', stat_energy_from: 'sensor.battery_out', stat_energy_to: 'sensor.battery_in' }],
  device_consumption: [{ stat_consumption: 'sensor.pump_energy' }],
};
