import { json, readUser } from '../../lib/common.js';

export async function onRequestGet({ env }) {
  const { data } = await readUser(env);
  return json(data);
}
