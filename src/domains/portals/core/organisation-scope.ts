import type {Prisma} from '@prisma/client';

export function selectedOrganisation(workspaceId:string):Prisma.CustomerOrganizationWhereInput{
 return {disabledAt:null,OR:[
   {workspaceId},
   {workspaceId:null,catalogueKey:{not:null},OR:[
     {workspaces:{some:{workspaceId,workspace:{organisationScope:'SELECTED'}}}},
     {workspaces:{none:{workspaceId}}, AND:[{portals:{some:{portal:{workspaceId,workspace:{organisationScope:'ALL'}}}}}]}
   ]}
 ]};
}