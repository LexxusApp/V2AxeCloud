import {validateStrongPassword} from './passwordPolicy';
export function validMemberPassword(password: unknown): password is string {
  return typeof password === 'string' && password.length <= 128 && !/\s/.test(password) && validateStrongPassword(password).ok;
}
