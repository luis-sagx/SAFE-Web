import { domainToASCII } from 'node:url';
import { isEmail, registerDecorator } from 'class-validator';
import disposableDomains from './disposable-email-domains.json';

const blockedDomains = new Set(disposableDomains);
// AdGuard Temp Mail, comprobado en el registro de SAFE-Web.
const localBlockedDomains = new Set(['hiding-post.com']);

function isNonDisposableEmail(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  const atSign = value.lastIndexOf('@');
  if (atSign === -1) return true;

  let domain = domainToASCII(value.slice(atSign + 1));
  while (domain.includes('.')) {
    // Deja que @IsEmail explique los errores de formato, incluso si coincide el dominio.
    if (blockedDomains.has(domain) || localBlockedDomains.has(domain)) {
      return !isEmail(value);
    }
    domain = domain.slice(domain.indexOf('.') + 1);
  }
  return true;
}

export function IsNonDisposableEmail() {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isNonDisposableEmail',
      target: object.constructor,
      propertyName,
      validator: {
        validate: isNonDisposableEmail,
        defaultMessage: () =>
          'Este correo es temporal. Usa un correo personal, laboral o institucional.',
      },
    });
  };
}
