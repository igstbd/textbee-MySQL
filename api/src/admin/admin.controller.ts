import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger'
import { AuthGuard } from '../auth/guards/auth.guard'
import { AdminGuard } from './admin.guard'
import { CreatePlanDTO, CreateUserApiKeyDTO, CreateUserDTO, SetUserPlanDTO, UpdatePlanDTO } from './admin.dto'
import { AdminService } from './admin.service'

@ApiTags('admin')
@ApiBearerAuth()
@ApiSecurity('x-api-key')
@Controller('admin')
@UseGuards(AuthGuard, AdminGuard)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('plans')
  @ApiOperation({ summary: 'List every plan, including inactive plans' })
  async listPlans() {
    return this.adminService.listPlans()
  }

  @Post('plans')
  @ApiOperation({ summary: 'Create a plan' })
  @ApiResponse({ status: 201, description: 'Plan created.' })
  async createPlan(@Body() body: CreatePlanDTO) {
    return this.adminService.createPlan(body)
  }

  @Patch('plans/:id')
  @ApiOperation({ summary: 'Update a plan' })
  async updatePlan(@Param('id') id: string, @Body() body: UpdatePlanDTO) {
    return this.adminService.updatePlan(id, body)
  }

  @Delete('plans/:id')
  @ApiOperation({ summary: 'Delete an unused plan' })
  async deletePlan(@Param('id') id: string) {
    return this.adminService.deletePlan(id)
  }

  @Get('users')
  @ApiOperation({ summary: 'List users and their active plan' })
  async listUsers(@Query('search') search?: string) {
    return this.adminService.listUsers(search)
  }

  @Post('users')
  @ApiOperation({
    summary: 'Create an account',
    description:
      'Creates a user who can sign in with email and password. The email is treated as verified unless emailVerified is false.',
  })
  @ApiResponse({ status: 201, description: 'Account created.' })
  async createUser(@Body() body: CreateUserDTO) {
    return this.adminService.createUser(body)
  }

  @Post('users/:id/api-keys')
  @ApiOperation({
    summary: 'Create an API key for any account',
    description:
      'Issues a new API key owned by the user in the path. The full key is returned once; only a masked copy can be listed later.',
  })
  @ApiResponse({ status: 201, description: 'API key created.' })
  async createApiKey(
    @Param('id') id: string,
    @Body() body: CreateUserApiKeyDTO,
  ) {
    return this.adminService.createApiKeyForUser(id, body?.name)
  }

  @Put('users/:id/plan')
  @ApiOperation({
    summary: 'Activate a plan for a user, or deactivate their paid plan',
  })
  async setUserPlan(@Param('id') id: string, @Body() body: SetUserPlanDTO) {
    return this.adminService.setUserPlan(id, body.planId ?? null)
  }
}
