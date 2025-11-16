import { Request, Response, NextFunction } from 'express';
import { validationResult, ValidationChain } from 'express-validator';
import logger from '../utils/logger';

/**
 * Middleware to handle validation errors
 */
export function validate(req: Request, res: Response, next: NextFunction): void {
  const errors = validationResult(req);
  
  if (!errors.isEmpty()) {
    logger.warn('Validation failed', { 
      path: req.path, 
      errors: errors.array() 
    });
    
    res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: errors.array().map((err) => ({
        field: err.type === 'field' ? err.path : undefined,
        message: err.msg,
      })),
    });
    return;
  }
  
  next();
}

/**
 * Create validation middleware chain
 */
export function createValidationChain(validations: ValidationChain[]) {
  return [...validations, validate];
}

export default { validate, createValidationChain };
