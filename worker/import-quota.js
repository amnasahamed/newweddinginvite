// Standalone Workers have no D1 binding. One shared object serializes admissions
// and retains only the current hour's hashed actors and the daily total.
export class ImportQuota {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const { actor, limit } = await request.json();
    const result = await this.state.blockConcurrencyWhile(async () => {
      const storage = this.state.storage;
      const hour = Math.floor(Date.now() / 3600000);
      const day = Math.floor(hour / 24);
      const previous = await storage.get('usage');
      const total = previous?.day === day ? previous.total : 0;
      const actors = previous?.hour === hour ? previous.actors : {};
      if ((actors[actor] || 0) >= 5) return 'hour';
      if (total >= limit) return 'day';
      actors[actor] = (actors[actor] || 0) + 1;
      await storage.put('usage', { day, hour, total: total + 1, actors });
      if (previous?.hour !== hour) await storage.setAlarm((hour + 1) * 3600000);
      return 'ok';
    });
    return new Response(result);
  }

  async alarm() {
    await this.state.blockConcurrencyWhile(async () => {
      const storage = this.state.storage;
      const previous = await storage.get('usage');
      const hour = Math.floor(Date.now() / 3600000);
      if (!previous || previous.hour >= hour) return;
      await storage.put('usage', { ...previous, actors: {} });
    });
  }
}
