import {
  IsEmail,
  IsIn,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { DEPARTMENTS, NormalizeEmail, TransformText } from '@comun';
import { IsEcuadorianId } from '../../cedula/cedula';
import { IsNonDisposableEmail } from '../disposable-email';

/// Solo letras (con tildes y ñ) y espacios entre palabras, y ningún espacio
/// como primer o último carácter, ni dos seguidos: eso es lo que distingue un
/// nombre compuesto real ("María José") de basura como " nombre" o "nombre  ".
/// Dígitos, guiones, apóstrofes y el resto de la puntuación de código (`;`,
/// `<`, `>`, etc.) quedan fuera por no estar en la lista, sin necesidad de
/// enumerarlos aparte.
///
/// Duplicado a propósito en `frontend/src/pages/Registro.tsx`: es el mismo
/// caso que `esCedulaEcuatoriana` (cedula.ts en los dos lados), no el del
/// dominio de correo, aquí sí hace falta la regla en el cliente para el
/// error antes de enviar, y no hay ningún endpoint al que consultarla.
export const NAME_PATTERN =
  /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+(?: [A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)*$/;
const MESSAGE_NAME = 'Solo se permiten letras y espacios entre palabras.';

/// Exportado para que `ResetPasswordDto` (issue #256) exija la misma
/// política, sin duplicar la regla en dos sitios que podrían desalinearse.
export const PASSWORD_PATTERN = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/;
export const PASSWORD_MESSAGE =
  'La contraseña debe incluir al menos una mayúscula, un número y un carácter especial.';

export class RegisterDto {
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  @Matches(NAME_PATTERN, { message: MESSAGE_NAME })
  @TransformText((value) => value.trim())
  nombre: string;

  @IsString()
  @MinLength(2)
  @MaxLength(50)
  @Matches(NAME_PATTERN, { message: MESSAGE_NAME })
  @TransformText((value) => value.trim())
  apellido: string;

  @IsEmail({}, { message: 'El correo no tiene un formato válido.' })
  @IsNonDisposableEmail()
  @MaxLength(120)
  @NormalizeEmail()
  email: string;

  /// Se limpian espacios, puntos y guiones antes de validar: mucha gente la
  /// escribe "1710034065" y mucha otra "171003406-5".
  ///
  /// El valor en claro se usa solo para calcular su HMAC y se descarta ahí
  /// mismo. Ver `apps/identidad/src/cedula/cedula.ts`.
  @IsEcuadorianId()
  @TransformText((value) => value.replace(/[\s.-]/g, ''))
  cedula: string;

  @IsString()
  @MinLength(8, { message: 'La contraseña debe tener al menos 8 caracteres.' })
  @MaxLength(128)
  @Matches(PASSWORD_PATTERN, { message: PASSWORD_MESSAGE })
  password: string;

  @IsIn(DEPARTMENTS, { message: 'Elige el departamento al que perteneces.' })
  department: string;
}
