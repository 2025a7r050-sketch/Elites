import type { Request, Response } from 'express';
import { getValidatedQuery } from '../../middleware/validate';
import { UnauthorizedError } from '../../utils/errors';
import type { SearchUsersQuery } from './users.schema';
import { usersService } from './users.service';

export const usersController = {
  async search(req: Request, res: Response): Promise<void> {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    const query = getValidatedQuery<SearchUsersQuery>(req);
    const result = await usersService.searchUsers(req.user.id, query);

    res.status(200).json({
      success: true,
      data: result,
    });
  },
};
