import { IsEmail, IsString, MaxLength } from 'class-validator';
import { NormalizeEmail, TransformText } from '@comun';
import { IsEcuadorianId } from '../../cedula/cedula';
import { IsNonDisposableEmail } from '../disposable-email';

export class ChangePendingEmailDto {
  @IsEcuadorianId()
  @TransformText((value) => value.replace(/[\s.-]/g, ''))
  cedula: string;

  @IsString()
  @MaxLength(128)
  password: string;

  @IsEmail({}, { message: 'El correo no tiene un formato válido.' })
  @IsNonDisposableEmail()
  @MaxLength(120)
  @NormalizeEmail()
  newEmail: string;
}
