import { z } from 'zod';

// Zod otherwise tries `new Function`, which the security policy forbids and reports. Every schema takes `z` from
// here, so that this runs before any is created. A side effect: package.json declares it to the bundler.
z.config({ jitless: true });

export { z };
